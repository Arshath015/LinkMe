import assert from "node:assert/strict";
import { test } from "node:test";
import {
  callGroq,
  callGroqJSON,
  classifyGroqFailure,
  GroqRequestError,
  groqAttemptTimeout,
  probeGroqUsage,
} from "@/lib/groq/client";
import { readUsage, resetUsageStateForTesting } from "@/lib/groq/usage";

type MockRequest = {
  model: string;
  max_tokens: number;
  response_format?: {
    type: string;
    json_schema?: { strict?: boolean };
  };
};

async function withGroqEnvironment(
  keyEntries: Record<string, string>,
  fetcher: typeof globalThis.fetch,
  run: () => Promise<void>
) {
  resetUsageStateForTesting();
  const savedKeys = Object.fromEntries(
    Object.keys(process.env)
      .filter((name) => /^GROQ_API_KEY_\d+$/.test(name))
      .map((name) => [name, process.env[name]])
  );
  const savedPersist = process.env.GROQ_USAGE_PERSIST;
  const savedNodeEnv = process.env.NODE_ENV;
  const savedOrgBuckets = process.env.GROQ_KEY_ORG_BUCKETS;
  const savedFetch = globalThis.fetch;
  for (const name of Object.keys(process.env)) {
    if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
  }
  delete process.env.GROQ_KEY_ORG_BUCKETS;
  Object.assign(process.env, keyEntries);
  process.env.GROQ_USAGE_PERSIST = "false";
  Reflect.set(process.env, "NODE_ENV", "test");
  globalThis.fetch = fetcher;

  try {
    await run();
  } finally {
    globalThis.fetch = savedFetch;
    for (const name of Object.keys(process.env)) {
      if (/^GROQ_API_KEY_\d+$/.test(name)) delete process.env[name];
    }
    Object.assign(process.env, savedKeys);
    if (savedPersist === undefined) delete process.env.GROQ_USAGE_PERSIST;
    else process.env.GROQ_USAGE_PERSIST = savedPersist;
    if (savedNodeEnv === undefined) Reflect.deleteProperty(process.env, "NODE_ENV");
    else Reflect.set(process.env, "NODE_ENV", savedNodeEnv);
    resetUsageStateForTesting();
    if (savedOrgBuckets === undefined) delete process.env.GROQ_KEY_ORG_BUCKETS;
    else process.env.GROQ_KEY_ORG_BUCKETS = savedOrgBuckets;
  }
}

function requestBody(init?: RequestInit): MockRequest {
  return JSON.parse(String(init?.body ?? "")) as MockRequest;
}

function completion(
  model: string,
  content: string,
  finishReason = "stop",
  headers: HeadersInit = {}
): Response {
  const responseHeaders = new Headers(headers);
  responseHeaders.set("content-type", "application/json");
  return new Response(JSON.stringify({
    id: "chatcmpl-test",
    object: "chat.completion",
    created: 1,
    model,
    choices: [{ index: 0, finish_reason: finishReason, message: { role: "assistant", content } }],
    usage: { prompt_tokens: 2, completion_tokens: 1, total_tokens: 3 },
  }), {
    status: 200,
    headers: responseHeaders,
  });
}

test("Groq attempt timeout stays under its per-request cap and shared deadline", () => {
  assert.equal(groqAttemptTimeout(undefined, 1_000), 30_000);
  assert.equal(groqAttemptTimeout(60_000, 1_000), 30_000);
  assert.equal(groqAttemptTimeout(5_001, 1_000), 4_001);
  assert.equal(groqAttemptTimeout(1_000, 1_000), null);
});

test("classifies restricted organizations, invalid requests, and timeouts", () => {
  assert.equal(
    classifyGroqFailure(400, "", "Organization has been restricted. Please reach out to support."),
    "organization_restricted"
  );
  assert.equal(classifyGroqFailure(400, "", "Invalid request payload."), "bad_request");
  assert.equal(classifyGroqFailure(408, "", "Request timed out."), "timeout");
});

test("records 429 headers, skips other keys for the cooled model, and falls back by model family", async () => {
  const attempts: { model: string; key: string }[] = [];
  const rateLimitedModel = "test/rate-window";
  await withGroqEnvironment(
    {
      GROQ_API_KEY_10: "first-test-key",
      GROQ_API_KEY_11: "second-test-key",
      GROQ_KEY_ORG_BUCKETS: '{"10":"org-shared","11":"org-shared"}',
    },
    async (_input, init) => {
      const body = requestBody(init);
      const key = new Headers(init?.headers).get("authorization")?.replace(/^Bearer /i, "") ?? "";
      attempts.push({ model: body.model, key });
      if (body.model === rateLimitedModel) {
        return new Response(JSON.stringify({ error: { message: "Rate limit exceeded." } }), {
          status: 429,
          headers: {
            "content-type": "application/json",
            "retry-after": "45",
            "x-ratelimit-limit-requests": "100",
            "x-ratelimit-remaining-requests": "0",
            "x-ratelimit-reset-requests": "1m",
            "x-ratelimit-limit-tokens": "8000",
            "x-ratelimit-remaining-tokens": "0",
            "x-ratelimit-reset-tokens": "45s",
          },
        });

      }
      return completion(body.model, "fallback succeeded");
    },
    async () => {
      const result = await callGroq({
        model: rateLimitedModel,
        system: "test",
        user: "test",
        maxDurationMs: 5_000,
      });
      const rateLimitAttempts = attempts.filter(({ model }) => model === rateLimitedModel);
      const fallbackAttempt = attempts.find(({ model }) => model !== rateLimitedModel);
      const usage = await readUsage();

      assert.equal(result, "fallback succeeded");
      assert.equal(rateLimitAttempts.length, 1);
      assert.notEqual(fallbackAttempt?.model.split("/")[0], rateLimitedModel.split("/")[0]);
      assert.ok((usage.rateLimitedUntil(rateLimitedModel) ?? 0) >= Date.now() + 40_000);
      assert.ok((usage.rateLimitedUntil(rateLimitedModel, "org-shared") ?? 0) >= Date.now() + 40_000);
      const stored = [usage.get(rateLimitedModel, 0), usage.get(rateLimitedModel, 1)]
        .find((entry) => entry?.status === "rate_limited");
      assert.equal(stored?.retryAfterSeconds, 45);
      assert.equal(stored?.remainingTokens, 0);
    }
  );
});

test("manual usage probe stores a successful one-token rate-limit snapshot", async () => {
  const model = "test/manual-successful-probe";
  const savedModel = process.env.GROQ_MODEL;
  process.env.GROQ_MODEL = model;
  let maxTokens = 0;

  try {
    await withGroqEnvironment(
      { GROQ_API_KEY_1: "synthetic-success-probe-key" },
      async (_input, init) => {
        maxTokens = requestBody(init).max_tokens;
        return completion(model, "1", "stop", {
          "x-ratelimit-limit-requests": "1000",
          "x-ratelimit-remaining-requests": "950",
          "x-ratelimit-reset-requests": "14h32m10s",
          "x-ratelimit-limit-tokens": "8000",
          "x-ratelimit-remaining-tokens": "7900",
          "x-ratelimit-reset-tokens": "45.2s",
        });
      },
      async () => {
        await probeGroqUsage();
        const snapshot = (await readUsage()).get(model, 0);

        assert.equal(maxTokens, 1);
        assert.equal(snapshot?.status, "ok");
        assert.equal(snapshot?.remainingRequests, 950);
        assert.equal(snapshot?.remainingTokens, 7900);
        assert.ok(snapshot?.rpdResetAt);
        assert.ok(snapshot?.tpmResetAt);
      }
    );
  } finally {
    if (savedModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = savedModel;
  }
});

test("manual usage probe makes one minimal request and records rate-limit headers without leaking credentials", async () => {
  const model = "test/manual-usage-probe";
  const testSecret = "synthetic-probe-key";
  const savedModel = process.env.GROQ_MODEL;
  process.env.GROQ_MODEL = model;
  let attempts = 0;
  let maxTokens = 0;

  try {
    await withGroqEnvironment(
      { GROQ_API_KEY_1: testSecret },
      async (_input, init) => {
        attempts++;
        maxTokens = requestBody(init).max_tokens;
        return new Response(JSON.stringify({ error: { message: "Rate limit exceeded." } }), {
          status: 429,
          headers: {
            "content-type": "application/json",
            "retry-after": "30",
            "x-ratelimit-limit-requests": "1000",
            "x-ratelimit-remaining-requests": "0",
            "x-ratelimit-reset-requests": "14h32m10s",
            "x-ratelimit-limit-tokens": "8000",
            "x-ratelimit-remaining-tokens": "0",
            "x-ratelimit-reset-tokens": "500ms",
          },
        });
      },
      async () => {
        await assert.rejects(probeGroqUsage(), (error: unknown) => {
          assert.ok(error instanceof GroqRequestError);
          assert.equal(error.message, "Could not refresh Groq usage status.");
          assert.ok(!error.message.includes(testSecret));
          return true;
        });

        const usage = await readUsage();
        const snapshot = usage.get(model, 0);
        assert.equal(attempts, 1);
        assert.equal(maxTokens, 1);
        assert.equal(snapshot?.status, "rate_limited");
        assert.equal(snapshot?.rpdResetAt && Date.parse(snapshot.rpdResetAt) - snapshot.updatedAt, 52_330_000);
        assert.equal(snapshot?.tpmResetAt && Date.parse(snapshot.tpmResetAt) - snapshot.updatedAt, 500);
        assert.ok((usage.rateLimitedUntil(model) ?? 0) > Date.now());
      }
    );
  } finally {
    if (savedModel === undefined) delete process.env.GROQ_MODEL;
    else process.env.GROQ_MODEL = savedModel;
  }
});

test("tries a different configured organization bucket before switching model families", async () => {
  const attempts: { model: string; key: string }[] = [];
  const firstModel = "test/org-bucket-window";
  await withGroqEnvironment(
    {
      GROQ_API_KEY_10: "first-test-key",
      GROQ_API_KEY_11: "second-test-key",
      GROQ_KEY_ORG_BUCKETS: '{"10":"org-a","11":"org-b"}',
    },
    async (_input, init) => {
      const body = requestBody(init);
      const key = new Headers(init?.headers).get("authorization")?.replace(/^Bearer /i, "") ?? "";
      attempts.push({ model: body.model, key });
      if (attempts.length === 1) {
        return new Response(JSON.stringify({ error: { message: "Rate limit exceeded." } }), {
          status: 429,
          headers: {
            "content-type": "application/json",
            "retry-after": "30",
            "x-ratelimit-limit-requests": "100",
            "x-ratelimit-remaining-requests": "0",
            "x-ratelimit-limit-tokens": "8000",
            "x-ratelimit-remaining-tokens": "0",
          },
        });
      }
      return completion(body.model, "different organization succeeded");
    },
    async () => {
      const result = await callGroq({
        model: firstModel,
        system: "test",
        user: "test",
        maxDurationMs: 5_000,
      });
      const usage = await readUsage();
      const failedBucket = attempts[0].key === "first-test-key" ? "org-a" : "org-b";
      const successfulBucket = failedBucket === "org-a" ? "org-b" : "org-a";

      assert.equal(result, "different organization succeeded");
      assert.deepEqual(attempts.map(({ model }) => model), [firstModel, firstModel]);
      assert.notEqual(attempts[0].key, attempts[1].key);
      assert.ok((usage.rateLimitedUntil(firstModel) ?? 0) >= Date.now() + 25_000);
      assert.ok((usage.rateLimitedUntil(firstModel, failedBucket) ?? 0) >= Date.now() + 25_000);
      assert.equal(usage.rateLimitedUntil(firstModel, successfulBucket), undefined);
    }
  );
});

test("falls back from strict schema to JSON object mode when the model rejects schemas", async () => {
  const formats: string[] = [];
  await withGroqEnvironment(
    { GROQ_API_KEY_1: "schema-test-key" },
    async (_input, init) => {
      const body = requestBody(init);
      formats.push(body.response_format?.type ?? "none");
      if (formats.length === 1) {
        return new Response(JSON.stringify({
          error: { message: "json_schema response_format is not supported on this model." },
        }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      return completion(body.model, '{"ok":true}');
    },
    async () => {
      const result = await callGroqJSON<{ ok: boolean }>({
        model: "openai/gpt-oss-20b",
        system: "test",
        user: "test",
        jsonSchema: {
          name: "test_result",
          schema: {
            type: "object",
            properties: { ok: { type: "boolean" } },
            required: ["ok"],
            additionalProperties: false,
          },
        },
        maxDurationMs: 5_000,
      });

      assert.deepEqual(result, { ok: true });
      assert.deepEqual(formats, ["json_schema", "json_object"]);
    }
  );
});

test("falls back from strict schema on any HTTP 400 and parses the JSON-object response", async () => {
  const formats: string[] = [];
  await withGroqEnvironment(
    { GROQ_API_KEY_1: "schema-validation-test-key" },
    async (_input, init) => {
      const body = requestBody(init);
      formats.push(body.response_format?.type ?? "none");
      if (formats.length === 1) {
        return new Response(JSON.stringify({
          error: { code: "json_validate_failed", message: "Response schema validation failed." },
        }), {
          status: 400,
          headers: { "content-type": "application/json" },
        });
      }
      return completion(body.model, '{"ok":true}');
    },
    async () => {
      const result = await callGroqJSON<{ ok: boolean }>({
        model: "openai/gpt-oss-20b",
        system: "test",
        user: "test",
        jsonSchema: {
          name: "test_result",
          schema: {
            type: "object",
            properties: { ok: { type: "boolean" } },
            required: ["ok"],
            additionalProperties: false,
          },
        },
        maxDurationMs: 5_000,
      });

      assert.deepEqual(result, { ok: true });
      assert.deepEqual(formats, ["json_schema", "json_object"]);
    }
  );
});

test("recovers from a truncated response by trying another model", async () => {
  const attemptedModels: string[] = [];
  await withGroqEnvironment(
    { GROQ_API_KEY_1: "truncation-test-key" },
    async (_input, init) => {
      const body = requestBody(init);
      attemptedModels.push(body.model);
      if (body.model === "openai/gpt-oss-120b") {
        return completion(body.model, '{"ok":', "length");
      }
      return completion(body.model, '{"ok":true}');
    },
    async () => {
      const result = await callGroqJSON<{ ok: boolean }>({
        model: "openai/gpt-oss-120b",
        system: "test",
        user: "test",
        maxDurationMs: 5_000,
      });
      assert.deepEqual(result, { ok: true });
      assert.ok(attemptedModels.length >= 2);
      assert.notEqual(attemptedModels[0], attemptedModels[1]);
    }
  );
});

test("returns a typed truncation failure when all model responses are cut off", async () => {
  await withGroqEnvironment(
    { GROQ_API_KEY_1: "truncation-fail-test-key" },
    async (_input, init) => {
      const body = requestBody(init);
      return completion(body.model, '{"incomplete":', "length");
    },
    async () => {
      await assert.rejects(
        callGroqJSON({
          model: "openai/gpt-oss-120b",
          system: "test",
          user: "test",
          maxDurationMs: 5_000,
        }),
        (error: unknown) =>
          error instanceof GroqRequestError && error.failureKind === "truncated"
      );
    }
  );
});
