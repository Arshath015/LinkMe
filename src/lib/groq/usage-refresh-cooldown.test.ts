import assert from "node:assert/strict";
import test from "node:test";
import {
  claimUsageRefreshCooldown,
  setUsageRefreshCooldownStoreForTesting,
} from "./usage-refresh-cooldown";

test("enforces the 30-second usage refresh cooldown through shared storage", async () => {
  const records = new Map<string, unknown>();
  const store = {
    async read(key: string) {
      return records.get(key) ?? null;
    },
    async create(key: string, value: unknown) {
      if (records.has(key)) {
        throw new Error("record already exists");
      }
      records.set(key, value);
    },
    async delete(key: string) {
      records.delete(key);
    },
  };
  setUsageRefreshCooldownStoreForTesting(store);

  try {
    assert.equal(await claimUsageRefreshCooldown("account-a", 30_000), true);
    assert.equal(await claimUsageRefreshCooldown("account-a", 30_001), false);
    assert.equal(await claimUsageRefreshCooldown("account-a", 59_999), false);
    assert.equal(await claimUsageRefreshCooldown("account-a", 60_000), true);
    assert.equal(await claimUsageRefreshCooldown("account-b", 60_000), true);
    assert.equal(records.size, 3);
  } finally {
    setUsageRefreshCooldownStoreForTesting(null);
  }
});
