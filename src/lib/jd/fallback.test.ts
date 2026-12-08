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

test("uses an explicit mandatory skills list instead of unrelated resume vocabulary", () => {
  const result = keywordOnlyAnalysis(`Engineer - Cloud & Infra Management
Cloud Knowledge: Microsoft Azure.
Communication Skills: Excellent verbal and written communication.
Skills
Mandatory Skills : Customer Support, Issue Resolution, Azure Cloud Assistance, Escalation Management, Client Satisfaction`);

  assert.deepEqual(result.requiredSkills, [
    "Customer Support",
    "Issue Resolution",
    "Azure Cloud Assistance",
    "Escalation Management",
    "Client Satisfaction",
  ]);
  assert.deepEqual(result.atsKeywords, result.requiredSkills);
  assert.equal(result.requiredSkills.includes("Excel"), false);
});
