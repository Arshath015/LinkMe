import assert from "node:assert/strict";
import { test } from "node:test";
import { extractExplicitExperienceYears } from "@/lib/jd/analyze";

test("extracts explicit minimum years of experience without treating unrelated year counts as requirements", () => {
  assert.equal(extractExplicitExperienceYears("Requires at least 5 years of professional experience."), 5);
  assert.equal(extractExplicitExperienceYears("3+ years experience with cloud platforms."), 3);
  assert.equal(extractExplicitExperienceYears("The company has operated for 12 years."), null);
});
