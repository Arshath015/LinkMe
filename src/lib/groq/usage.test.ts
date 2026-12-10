import assert from "node:assert/strict";
import { test } from "node:test";
import { availability, latestUsageForModel, parseUsageFile } from "@/lib/groq/usage";

test("migrates valid entries from the legacy per-key usage snapshot", () => {
  const updatedAt = 1_794_475_109_891;
  const parsed = parseUsageFile(
    {
      "0": {
        keyIndex: 0,
        status: "ok",
        limitRequests: 1000,
        remainingRequests: 999,
        resetRequestsSeconds: 86.4,
        limitTokens: 8000,
        remainingTokens: 6192,
        resetTokensSeconds: 13.56,
        updatedAt,
      },
      "1": {
        keyIndex: 1,
        status: "error",
        limitRequests: null,
        remainingRequests: null,
        updatedAt,
      },
    },
    "openai/gpt-oss-120b"
  );

  assert.equal(parsed.migrated, true);
  assert.equal(parsed.file.lastModel, "openai/gpt-oss-120b");
  assert.deepEqual(parsed.file.entries["openai/gpt-oss-120b#0"], {
    keyIndex: 0,
    model: "openai/gpt-oss-120b",
    status: "ok",
    limitRequests: 1000,
    remainingRequests: 999,
    resetRequestsSeconds: 86.4,
    limitTokens: 8000,
    remainingTokens: 6192,
    resetTokensSeconds: 13.56,
    retryAfterSeconds: null,
    reason: null,
    updatedAt,
  });
  assert.equal(Object.keys(parsed.file.entries).length, 1);
});

test("reads quarantined key names from the current snapshot and defaults old snapshots to none", () => {
  const parsed = parseUsageFile(
    {
      version: 2,
      lastModel: null,
      entries: {},
      quarantinedKeys: {
        GROQ_API_KEY_59: Date.now() + 60_000,
        GROQ_API_KEY_invalid: Date.now() + 60_000,
      },
    },
    "openai/gpt-oss-120b"
  );
  const oldSnapshot = parseUsageFile(
    { version: 2, lastModel: null, entries: {} },
    "openai/gpt-oss-120b"
  );
  const malformedQuarantine = parseUsageFile(
    { version: 2, lastModel: null, entries: {}, quarantinedKeys: "invalid" },
    "openai/gpt-oss-120b"
  );

  assert.deepEqual(Object.keys(parsed.file.quarantinedKeys ?? {}), ["GROQ_API_KEY_59"]);
  assert.deepEqual(oldSnapshot.file.quarantinedKeys, {});
  assert.deepEqual(malformedQuarantine.file.quarantinedKeys, {});
});

test("does not migrate a legacy entry without usable rate-limit headers", () => {
  const parsed = parseUsageFile(
    {
      "0": {
        keyIndex: 0,
        status: "error",
        limitRequests: null,
        remainingRequests: null,
        updatedAt: 1,
      },
    },
    "openai/gpt-oss-120b"
  );

  assert.equal(parsed.migrated, false);
  assert.deepEqual(parsed.file.entries, {});
});

test("keeps the provider-reported remainder when reset headers are missing", () => {
  const updatedAt = 10_000;
  const current = availability(
    {
      keyIndex: 0,
      model: "openai/gpt-oss-120b",
      status: "ok",
      limitRequests: 1000,
      remainingRequests: 997,
      resetRequestsSeconds: null,
      limitTokens: 8000,
      remainingTokens: 6100,
      resetTokensSeconds: null,
      retryAfterSeconds: null,
      reason: null,
      updatedAt,
    },
    updatedAt + 30_000
  );

  assert.equal(current.requests, 997);
  assert.equal(current.tokens, 6100);
});

test("refills token and request capacity according to Groq reset durations", () => {
  const updatedAt = 10_000;
  const current = availability(
    {
      keyIndex: 0,
      model: "openai/gpt-oss-120b",
      status: "ok",
      limitRequests: 1000,
      remainingRequests: 800,
      resetRequestsSeconds: 100,
      limitTokens: 8000,
      remainingTokens: 6000,
      resetTokensSeconds: 60,
      retryAfterSeconds: null,
      reason: null,
      updatedAt,
    },
    updatedAt + 30_000
  );

  assert.equal(current.requests, 860);
  assert.equal(current.tokens, 7000);
});

test("uses the freshest organization-level snapshot instead of counting key quotas separately", () => {
  const older = {
    keyIndex: 0,
    model: "openai/gpt-oss-120b",
    status: "ok" as const,
    limitRequests: 1000,
    remainingRequests: 950,
    resetRequestsSeconds: 100,
    limitTokens: 8000,
    remainingTokens: 6000,
    resetTokensSeconds: 60,
    retryAfterSeconds: null,
    reason: null,
    updatedAt: 10_000,
  };
  const newer = {
    ...older,
    keyIndex: 1,
    remainingRequests: 947,
    remainingTokens: 5600,
    updatedAt: 20_000,
  };

  assert.equal(latestUsageForModel([older, undefined, newer]), newer);
});

test("parses organization-bucket cooldowns without accepting malformed or expired entries", () => {
  const activeUntil = Date.now() + 60_000;
  const parsed = parseUsageFile(
    {
      version: 2,
      lastModel: null,
      entries: {},
      rateLimitedUntilByOrgModel: {
        "org-a#openai/gpt-oss-20b": activeUntil,
        "org-b#openai/gpt-oss-20b": Date.now() - 1,
        "bad bucket#openai/gpt-oss-20b": activeUntil,
        "org-a#not-a-model": activeUntil,
      },
    },
    "openai/gpt-oss-120b"
  );

  assert.deepEqual(parsed.file.rateLimitedUntilByOrgModel, {
    "org-a#openai/gpt-oss-20b": activeUntil,
  });
});
