import assert from "node:assert/strict";
import { test } from "node:test";
import {
  GroqAllKeysExhaustedError,
  GroqRequestError,
} from "@/lib/groq/client";
import {
  resumeGenerationFailure,
  ResumePageLimitError,
} from "@/lib/pipeline/generation-errors";
import {
  PARTIAL_REWRITE_FALLBACK_MESSAGE,
  resumeGenerationFailureMessage,
} from "@/lib/pipeline/generation-messages";

const quotaHeaders = {
  limitRequests: 100,
  remainingRequests: 0,
  resetRequestsSeconds: 60,
  limitTokens: 10_000,
  remainingTokens: 0,
  resetTokensSeconds: 60,
  retryAfterSeconds: 30,
};

test("classifies Groq 429s and exposes only safe retry diagnostics", () => {
  const failure = resumeGenerationFailure(new GroqAllKeysExhaustedError("provider message", [{
    model: "openai/gpt-oss-20b",
    keyIndex: 0,
    keyName: "GROQ_API_KEY_1",
    kind: "rate_limited",
    status: 429,
    message: "provider message",
    finishReason: "unknown",
    rateLimitHeaders: quotaHeaders,
  }]));

  assert.equal(failure.code, "RESUME_PROVIDER_RATE_LIMITED");
  assert.equal(failure.status, 429);
  assert.equal(failure.retryAfterSeconds, 30);
  assert.deepEqual(failure.diagnostics.httpStatuses, [429]);
  assert.deepEqual(failure.diagnostics.finishReasons, ["unknown"]);
  assert.equal(JSON.stringify(failure).includes("GROQ_API_KEY_1"), false);
  assert.equal(failure.message.toLowerCase().includes("knowledge base"), false);
});

test("maps truncated and unusable structured output to a safe typed response", () => {
  const failure = resumeGenerationFailure(new GroqRequestError(
    "raw provider response",
    [{ model: "model", keyIndex: 0, keyName: "key", kind: "truncated", status: 200, message: "raw", finishReason: "length" }],
    "truncated"
  ));

  assert.equal(failure.code, "RESUME_OUTPUT_INVALID");
  assert.equal(failure.status, 502);
  assert.deepEqual(failure.diagnostics.finishReasons, ["length"]);
  assert.equal(failure.message.toLowerCase().includes("knowledge base"), false);
});

test("returns a distinct non-Knowledge-Base page-limit message", () => {
  const failure = resumeGenerationFailure(new ResumePageLimitError());
  assert.equal(failure.code, "RESUME_PAGE_LIMIT");
  assert.equal(failure.status, 422);
  assert.equal(failure.message.toLowerCase().includes("knowledge base"), false);
});

test("does not expose arbitrary provider or user exception text", () => {
  const failure = resumeGenerationFailure(new Error("private input text"));
  assert.equal(failure.code, "RESUME_GENERATION_FAILED");
  assert.equal(failure.message, "Resume generation failed. Please try again.");
  assert.equal(JSON.stringify(failure).includes("private input text"), false);
});

test("provides a distinct UI message for partial verbatim preservation", () => {
  assert.match(PARTIAL_REWRITE_FALLBACK_MESSAGE, /kept exactly as written/);
  assert.equal(resumeGenerationFailureMessage("toString"), null);
});
