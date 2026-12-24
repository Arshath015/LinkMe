import assert from "node:assert/strict";
import test from "node:test";
import { withSafeApiErrors } from "./safe-handler";

test("login and usage boundaries turn storage exceptions into structured non-sensitive JSON", async () => {
  const logged: string[] = [];
  const originalError = console.error;
  console.error = (...values: unknown[]) => logged.push(values.map(String).join(" "));
  try {
    for (const route of ["login", "groq-status"]) {
      const handler = withSafeApiErrors(route, async () => {
        throw new Error("storage backend detail");
      });
      const response = await handler(new Request("https://example.test/api"));

      assert.equal(response.status, 500);
      assert.deepEqual(await response.json(), {
        error: "The request could not be completed.",
        code: "INTERNAL_API_ERROR",
      });
    }
    assert.equal(logged.length, 2);
    assert.equal(logged[0].includes("storage backend detail"), false);
    assert.match(logged[0], /"errorCode":"INTERNAL_API_ERROR"/);
    assert.match(logged[0], /"errorName":"Error"/);
  } finally {
    console.error = originalError;
  }
});

test("normalizes an empty server error response to valid JSON", async () => {
  const handler = withSafeApiErrors("test-empty", async () => new Response(null, { status: 500 }));
  const response = await handler(new Request("https://example.test/api"));

  assert.equal(response.status, 500);
  assert.match(response.headers.get("content-type") ?? "", /application\/json/);
  assert.deepEqual(await response.json(), {
    error: "The request could not be completed.",
    code: "API_HTTP_500",
  });
});

test("converts malformed request parsing failures into structured JSON", async () => {
  const handler = withSafeApiErrors("test-malformed", async (request: Request) => {
    await request.json();
    return Response.json({ ok: true });
  });
  const response = await handler(new Request("https://example.test/api", {
    method: "POST",
    body: "{",
  }));

  assert.equal(response.status, 500);
  assert.deepEqual(await response.json(), {
    error: "The request could not be completed.",
    code: "INTERNAL_API_ERROR",
  });
});

test("preserves retry headers and adds a code to structured rate-limit errors", async () => {
  const handler = withSafeApiErrors("test-refresh", async () =>
    Response.json(
      { error: "Usage refresh is cooling down. Try again shortly." },
      { status: 429, headers: { "Retry-After": "30" } }
    )
  );
  const response = await handler(new Request("https://example.test/api"));

  assert.equal(response.status, 429);
  assert.equal(response.headers.get("Retry-After"), "30");
  assert.deepEqual(await response.json(), {
    error: "Usage refresh is cooling down. Try again shortly.",
    code: "API_HTTP_429",
  });
});
