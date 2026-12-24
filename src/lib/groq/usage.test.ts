import assert from "node:assert/strict";
import { test } from "node:test";
import {
  availability,
  latestUsageForModel,
  parseGroqDurationSeconds,
  parseUsageFile,
  recordUsage,
  readUsage,
  resetUsageStateForTesting,
  resetAtFromDuration,
  setUsagePersistenceAdapterForTesting,
} from "@/lib/groq/usage";

test("parses Groq reset durations into exact ISO refresh timestamps", () => {
  const capturedAt = Date.UTC(2026, 0, 1, 0, 0, 0);

  assert.equal(parseGroqDurationSeconds("14h32m10s"), 52_330);
  assert.equal(parseGroqDurationSeconds("45.2s"), 45.2);
  assert.equal(parseGroqDurationSeconds("500ms"), 0.5);
  assert.equal(parseGroqDurationSeconds("invalid"), null);
  assert.equal(
    resetAtFromDuration(capturedAt, "14h32m10s"),
    new Date(capturedAt + 52_330_000).toISOString()
  );
  assert.equal(
    resetAtFromDuration(capturedAt, "45.2s"),
    new Date(capturedAt + 45_200).toISOString()
  );
  assert.equal(
    resetAtFromDuration(capturedAt, "500ms"),
    new Date(capturedAt + 500).toISOString()
  );
});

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
    rpdResetAt: new Date(updatedAt + 86_400).toISOString(),
    tpmResetAt: new Date(updatedAt + 13_560).toISOString(),
  });
  assert.equal(Object.keys(parsed.file.entries).length, 1);
});

test("reloads persisted quota after a simulated cold start without losing its measured usage", async () => {
  const model = "test/persisted-usage";
  const updatedAt = Date.UTC(2026, 0, 1, 0, 0, 0);
  let persisted: unknown = null;
  resetUsageStateForTesting();
  setUsagePersistenceAdapterForTesting({
    async read() {
      return persisted === null ? null : JSON.parse(JSON.stringify(persisted));
    },
    async write(value) {
      persisted = JSON.parse(JSON.stringify(value));
    },
  });

  try {
    await recordUsage([{
      keyIndex: 0,
      model,
      status: "ok",
      limitRequests: 1000,
      remainingRequests: 0,
      resetRequestsSeconds: 86_400,
      limitTokens: 8000,
      remainingTokens: 0,
      resetTokensSeconds: 60,
      retryAfterSeconds: null,
      reason: null,
      updatedAt,
      rpdResetAt: resetAtFromDuration(updatedAt, "24h"),
      tpmResetAt: resetAtFromDuration(updatedAt, "60s"),
    }], model);
    resetUsageStateForTesting();

    const coldStartSnapshot = await readUsage();
    const reloadedEntry = coldStartSnapshot.get(model, 0);
    assert.equal(coldStartSnapshot.lastModel, model);
    assert.equal(reloadedEntry?.remainingRequests, 0);
    assert.equal(availability(reloadedEntry, updatedAt).requests, 0);
    assert.equal(reloadedEntry?.rpdResetAt, resetAtFromDuration(updatedAt, "24h"));
    assert.equal(availability(reloadedEntry, updatedAt + 86_400_000).requests, 1000);
  } finally {
    setUsagePersistenceAdapterForTesting(null);
    resetUsageStateForTesting();
  }
});

test("throttles routine Groq snapshot writes but persists an explicitly refreshed snapshot", async () => {
  let writes = 0;
  const model = "test/throttled-usage";
  const entry = (remainingRequests: number) => ({
    keyIndex: 0,
    model,
    status: "ok" as const,
    limitRequests: 100,
    remainingRequests,
    resetRequestsSeconds: 60,
    limitTokens: 2000,
    remainingTokens: 1500,
    resetTokensSeconds: 60,
    retryAfterSeconds: null,
    reason: null,
    updatedAt: Date.now(),
  });
  resetUsageStateForTesting();
  setUsagePersistenceAdapterForTesting({
    async read() {
      return null;
    },
    async write() {
      writes++;
    },
  });

  try {
    await recordUsage([entry(90)], model);
    await recordUsage([entry(80)], model);
    assert.equal(writes, 1);
    await recordUsage([entry(70)], model, [], {}, {}, true);
    assert.equal(writes, 2);
    await recordUsage([], null, ["GROQ_API_KEY_1"]);
    assert.equal(writes, 3);
  } finally {
    setUsagePersistenceAdapterForTesting(null);
    resetUsageStateForTesting();
  }
});

test("keeps an in-memory Groq snapshot and reports a warning when persistence is unavailable", async () => {
  const model = "test/unavailable-storage";
  resetUsageStateForTesting();
  setUsagePersistenceAdapterForTesting({
    async read() {
      throw new Error("storage adapter unavailable");
    },
    async write() {
      throw new Error("storage adapter unavailable");
    },
  });

  try {
    await recordUsage([{
      keyIndex: 0,
      model,
      status: "ok",
      limitRequests: 100,
      remainingRequests: 73,
      resetRequestsSeconds: null,
      limitTokens: 2000,
      remainingTokens: 1400,
      resetTokensSeconds: null,
      retryAfterSeconds: null,
      reason: null,
      updatedAt: Date.now(),
    }], model);

    const snapshot = await readUsage();
    assert.match(snapshot.persistenceWarning ?? "", /Could not (read|persist)/);
    assert.equal(snapshot.get(model, 0)?.remainingRequests, 73);
  } finally {
    setUsagePersistenceAdapterForTesting(null);
    resetUsageStateForTesting();
  }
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
