import assert from "node:assert/strict";
import { test } from "node:test";
import { callGroq, classifyGroqFailure, groqAttemptTimeout } from "@/lib/groq/client";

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

test("continues through restricted, invalid, and rate-limited keys until a later key succeeds", async () => {
  const savedKeys = Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => /^GROQ_API_KEY_\d+$/.test(name))
      .map((name) => [name, process.env[name]])
  );
  const savedPersist = process.env.GROQ_USAGE_PERSIST;
  const savedFetch = globalThis.fetch;
  const attempts: string[] = [];

  for (const name of Object.keys(process.env)) {
    if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
  }
  process.env.GROQ_API_KEY_117 = "healthy-test-key";
  process.env.GROQ_API_KEY_118 = "rate-limited-test-key";
  process.env.GROQ_API_KEY_119 = "invalid-test-key";
  process.env.GROQ_API_KEY_120 = "restricted-test-key";
  process.env.GROQ_USAGE_PERSIST = "false";
  globalThis.fetch = async (_input, init) => {
    const key = new Headers(init?.headers).get("authorization")?.replace(/^Bearer /i, "") ?? "";
    attempts.push(key);
    if (key === "restricted-test-key") {
      return new Response(JSON.stringify({ error: { message: "Organization has been restricted." } }), {
        status: 400,
        headers: { "content-type": "application/json" },
      });
    }
    if (key === "invalid-test-key") {
      return new Response(JSON.stringify({ error: { message: "Invalid API key." } }), {
        status: 401,
        headers: { "content-type": "application/json" },
      });
    }
    if (key === "rate-limited-test-key") {
      return new Response(JSON.stringify({ error: { message: "Rate limit exceeded." } }), {
        status: 429,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1,
      model: "openai/gpt-oss-120b",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "standby succeeded" } }],
      usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const result = await callGroq({ system: "test", user: "test", maxDurationMs: 5_000 });
    assert.equal(result, "standby succeeded");
    assert.deepEqual(attempts, [
      "restricted-test-key",
      "invalid-test-key",
      "rate-limited-test-key",
      "healthy-test-key",
    ]);
  } finally {
    globalThis.fetch = savedFetch;
    for (const name of Object.keys(process.env)) {
      if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
    }
    Object.assign(process.env, savedKeys);
    if (savedPersist === undefined) delete process.env.GROQ_USAGE_PERSIST;
    else process.env.GROQ_USAGE_PERSIST = savedPersist;
  }
});

test("retries an oversized Groq request with a smaller completion budget", async () => {
  const savedKeys = Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => /^GROQ_API_KEY_\d+$/.test(name))
      .map((name) => [name, process.env[name]])
  );
  const savedPersist = process.env.GROQ_USAGE_PERSIST;
  const savedFetch = globalThis.fetch;
  const requestedMaxTokens: number[] = [];

  for (const name of Object.keys(process.env)) {
    if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
  }
  process.env.GROQ_API_KEY_1 = "adaptive-test-key";
  process.env.GROQ_USAGE_PERSIST = "false";
  globalThis.fetch = async (_input, init) => {
    const body = JSON.parse(String(init?.body ?? "")) as { max_tokens: number };
    requestedMaxTokens.push(body.max_tokens);
    if (body.max_tokens > 1_536) {
      return new Response(JSON.stringify({ error: { message: "Request too large for this model." } }), {
        status: 413,
        headers: { "content-type": "application/json" },
      });
    }
    return new Response(JSON.stringify({
      id: "chatcmpl-test",
      object: "chat.completion",
      created: 1,
      model: "qwen/qwen3.8-27b",
      choices: [{ index: 0, finish_reason: "stop", message: { role: "assistant", content: "smaller request succeeded" } }],
      usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
    }), {
      status: 200,
      headers: { "content-type": "application/json" },
    });
  };

  try {
    const result = await callGroq({
      system: "test",
      user: "test",
      model: "qwen/qwen3.8-27b",
      maxTokens: 4_096,
      maxDurationMs: 5_000,
    });
    assert.equal(result, "smaller request succeeded");
    assert.deepEqual(requestedMaxTokens, [4_096, 2_048, 1_024]);
  } finally {
    globalThis.fetch = savedFetch;
    for (const name of Object.keys(process.env)) {
      if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
    }
    Object.assign(process.env, savedKeys);
    if (savedPersist === undefined) delete process.env.GROQ_USAGE_PERSIST;
    else process.env.GROQ_USAGE_PERSIST = savedPersist;
  }
});
