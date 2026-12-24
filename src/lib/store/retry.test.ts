import assert from "node:assert/strict";
import test from "node:test";
import { retryTransientStoreOperation } from "./retry";

test("retries a transient connection failure twice and returns the recovered value", async () => {
  let attempts = 0;
  const delays: number[] = [];
  const result = await retryTransientStoreOperation(
    async () => {
      attempts++;
      if (attempts < 3) {
        const error = new Error("temporary connection interruption") as Error & { code: string };
        error.code = "ECONNRESET";
        throw error;
      }
      return "recovered";
    },
    async (milliseconds) => {
      delays.push(milliseconds);
    }
  );

  assert.equal(result, "recovered");
  assert.equal(attempts, 3);
  assert.deepEqual(delays, [300, 600]);
});

test("does not retry permanent storage errors", async () => {
  let attempts = 0;
  await assert.rejects(
    retryTransientStoreOperation(async () => {
      attempts++;
      throw new Error("invalid storage permissions");
    }, async () => undefined),
    /invalid storage permissions/
  );
  assert.equal(attempts, 1);
});

test("retries transient Blob service availability failures", async () => {
  let attempts = 0;
  const result = await retryTransientStoreOperation(
    async () => {
      attempts++;
      if (attempts === 1) {
        const error = new Error("service unavailable");
        error.name = "BlobServiceNotAvailable";
        throw error;
      }
      return true;
    },
    async () => undefined
  );

  assert.equal(result, true);
  assert.equal(attempts, 2);
});
