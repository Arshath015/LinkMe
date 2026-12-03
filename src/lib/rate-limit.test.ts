import assert from "node:assert/strict";
import { test } from "node:test";
import { rateLimit } from "@/lib/rate-limit";

test("blocks after the limit and recovers after the window", () => {
  assert.equal(rateLimit("a", 2, 1000, 0), true);
  assert.equal(rateLimit("a", 2, 1000, 10), true);
  assert.equal(rateLimit("a", 2, 1000, 20), false);
  assert.equal(rateLimit("b", 2, 1000, 20), true);
  assert.equal(rateLimit("a", 2, 1000, 1100), true);
});
