import assert from "node:assert/strict";
import { test } from "node:test";
import { classifyGroqFailure, groqAttemptTimeout } from "@/lib/groq/client";

test("Groq attempt timeout stays under its per-request cap and remaining call deadline", () => {
  assert.equal(groqAttemptTimeout(undefined, 1_000), 30_000);
  assert.equal(groqAttemptTimeout(60_000, 1_000), 30_000);
  assert.equal(groqAttemptTimeout(5_001, 1_000), 4_001);
  assert.equal(groqAttemptTimeout(1_000, 1_000), null);
});

test("classifies a restricted Groq organization separately from a bad request", () => {
  assert.equal(
    classifyGroqFailure(400, "", "Organization has been restricted. Please reach out to support."),
    "organization_restricted"
  );
  assert.equal(classifyGroqFailure(400, "", "Invalid request payload."), "bad_request");
});
