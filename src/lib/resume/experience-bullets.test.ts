import assert from "node:assert/strict";
import { test } from "node:test";
import { areNearDuplicateExperienceBullets } from "@/lib/resume/experience-bullets";

test("recognizes near-duplicate bullets but keeps unrelated work separate", () => {
  assert.equal(
    areNearDuplicateExperienceBullets(
      "Built Python reporting platform for finance team.",
      "Built Python reporting platform for finance."
    ),
    true
  );
  assert.equal(
    areNearDuplicateExperienceBullets(
      "Built Python reporting platform for finance team.",
      "Managed customer support escalations across regional teams."
    ),
    false
  );
});

test("does not collapse bullets with different numeric outcomes", () => {
  assert.equal(
    areNearDuplicateExperienceBullets(
      "Reduced report processing time by 40% using Python automation.",
      "Reduced report processing time by 25% using Python automation."
    ),
    false
  );
});
