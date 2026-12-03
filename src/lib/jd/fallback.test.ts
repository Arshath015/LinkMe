import assert from "node:assert/strict";
import { test } from "node:test";
import { keywordOnlyAnalysis } from "@/lib/jd/fallback";

test("finds only skills literally named in the text", () => {
  const result = keywordOnlyAnalysis("Data Analyst, Dubai. Required: SQL, Python and Power BI. JavaScript is not Java.");
  assert.equal(result.jobTitle, "Data Analyst");
  assert.ok(["SQL", "Python", "Power BI", "JavaScript", "Java"].every((s) => result.requiredSkills.includes(s)));
  assert.equal(result.requiredSkills.includes("Tableau"), false);
  assert.equal(keywordOnlyAnalysis("JavaScript developer").requiredSkills.includes("Java"), false);
});
