import assert from "node:assert/strict";
import { test } from "node:test";
import { availableGroqKeyIndices, collectGroqKeyEntries, collectGroqKeys } from "@/lib/groq/keys";

test("collects all configured numbered keys in numeric order", () => {
  const keys = collectGroqKeys({
    GROQ_API_KEY_22: "key-22",
    GROQ_API_KEY_2: " key-2 ",
    GROQ_API_KEY_21: "key-21",
    GROQ_API_KEY_1: "key-1",
    GROQ_API_KEY_4: "  ",
    GROQ_API_KEY_invalid: "ignored",
    GROQ_API_KEY_0: "ignored",
  });

  assert.deepEqual(keys, ["key-1", "key-2", "key-21", "key-22"]);
});

test("retains each sorted key's exact environment variable name when suffixes are non-contiguous", () => {
  const entries = collectGroqKeyEntries({
    GROQ_API_KEY_22: "key-22",
    GROQ_API_KEY_2: " key-2 ",
    GROQ_API_KEY_1: "key-1",
  });

  assert.deepEqual(
    entries.map(({ name }) => name),
    ["GROQ_API_KEY_1", "GROQ_API_KEY_2", "GROQ_API_KEY_22"]
  );
  assert.deepEqual(
    entries.map(({ value }) => value),
    ["key-1", "key-2", "key-22"]
  );
  assert.deepEqual(
    entries.map(({ orgBucket }) => orgBucket),
    ["unassigned", "unassigned", "unassigned"]
  );
});

test("groups configured key slots by non-secret Groq organization bucket labels", () => {
  const entries = collectGroqKeyEntries({
    GROQ_API_KEY_1: "test-secret-one",
    GROQ_API_KEY_2: "test-secret-two",
    GROQ_API_KEY_5: "test-secret-five",
    GROQ_KEY_ORG_BUCKETS: '{"1":"org-a","2":"org-a","5":"org-b"}',
  });

  assert.deepEqual(
    entries.map(({ orgBucket }) => orgBucket),
    ["org-a", "org-a", "org-b"]
  );
  assert.deepEqual(
    entries.map(({ name }) => name),
    ["GROQ_API_KEY_1", "GROQ_API_KEY_2", "GROQ_API_KEY_5"]
  );
});

test("rejects malformed org bucket configuration without echoing its contents", () => {
  assert.throws(
    () => collectGroqKeyEntries({
      GROQ_API_KEY_1: "test-secret",
      GROQ_KEY_ORG_BUCKETS: "not-json",
    }),
    (error: unknown) =>
      error instanceof Error &&
      error.message.includes("GROQ_KEY_ORG_BUCKETS") &&
      !error.message.includes("not-json")
  );
});

test("excludes quarantined keys by environment variable name without shifting the remaining entries", () => {
  const entries = collectGroqKeyEntries({
    GROQ_API_KEY_22: "key-22",
    GROQ_API_KEY_2: "key-2",
    GROQ_API_KEY_1: "key-1",
  });

  assert.deepEqual(availableGroqKeyIndices(entries, new Set(["GROQ_API_KEY_2"])), [0, 2]);
});
