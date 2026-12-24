import assert from "node:assert/strict";
import test from "node:test";
import { readJsonSafely } from "./clientError";

test("reports a useful retry message for an empty HTTP 500 response", async () => {
  await assert.rejects(
    readJsonSafely(new Response("", { status: 500, statusText: "Internal Server Error" })),
    /Server is waking up or temporarily unavailable \(HTTP 500\)/
  );
});

test("reports a useful retry message for an HTML gateway 502 response", async () => {
  await assert.rejects(
    readJsonSafely(new Response("<html>gateway unavailable</html>", {
      status: 502,
      statusText: "Bad Gateway",
      headers: { "Content-Type": "text/html" },
    })),
    /Server is waking up or temporarily unavailable \(HTTP 502\)/
  );
});

test("handles a blank HTTP 504 response without exposing a JSON parse error", async () => {
  await assert.rejects(
    readJsonSafely(new Response("  ", { status: 504, statusText: "Gateway Timeout" })),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes("HTTP 504") &&
      !error.message.includes("Unexpected end of JSON input")
  );
});

test("preserves structured API errors and returns valid JSON responses", async () => {
  await assert.rejects(
    readJsonSafely(new Response(JSON.stringify({ error: "Try again", code: "TEMPORARY" }), { status: 503 })),
    /Try again/
  );
  assert.deepEqual(
    await readJsonSafely(new Response(JSON.stringify({ ok: true }), { status: 200 })),
    { ok: true }
  );
});
