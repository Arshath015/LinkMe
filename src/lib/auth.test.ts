import assert from "node:assert/strict";
import { test } from "node:test";
import { createSessionToken, verifySessionToken } from "@/lib/auth";
import { emailHash } from "@/lib/accounts";
import { hasValidPasswordLength } from "@/lib/password-policy";

test("session tokens preserve scoped identity and reject tampering", async () => {
  process.env.AUTH_SECRET = "test-only-session-signing-secret-with-enough-entropy";
  const token = await createSessionToken({
    userId: "e62b5ea1-8603-49bc-86b4-9be390a2f990",
    emailHash: "a".repeat(64),
    dataScope: "e62b5ea1-8603-49bc-86b4-9be390a2f990",
  });

  const claims = await verifySessionToken(token);
  assert.ok(claims);
  assert.equal(claims.userId, "e62b5ea1-8603-49bc-86b4-9be390a2f990");
  assert.equal(claims.emailHash, "a".repeat(64));
  assert.equal(claims.dataScope, claims.userId);
  assert.equal(await verifySessionToken(`${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`), null);
});

test("email hashes are normalized case-insensitively", () => {
  assert.equal(emailHash("Candidate@Example.com"), emailHash(" candidate@example.com "));
});

test("signup password policy accepts 8 through 256 characters", () => {
  assert.equal(hasValidPasswordLength("a".repeat(7)), false);
  assert.equal(hasValidPasswordLength("a".repeat(8)), true);
  assert.equal(hasValidPasswordLength("a".repeat(256)), true);
  assert.equal(hasValidPasswordLength("a".repeat(257)), false);
});
