import assert from "node:assert/strict";
import { test } from "node:test";
import { applyAccountSkillPreference, normalizeAccountPreferences } from "@/lib/account-preferences";
import type { JDAnalysis } from "@/lib/types";

const analysis: JDAnalysis = {
  jobTitle: "Support Engineer",
  company: "",
  location: "",
  isRemote: false,
  region: "domestic",
  responsibilities: [],
  requiredSkills: ["Troubleshooting"],
  preferredSkills: [],
  atsKeywords: [],
  autoIncludedSkills: ["Troubleshooting"],
  seniorityLevel: "",
  summary: "",
};

test("transferable-skill inclusion defaults off and is account-opt-in", () => {
  assert.deepEqual(normalizeAccountPreferences(null), { autoIncludeTransferableSkills: false });
  assert.deepEqual(
    normalizeAccountPreferences({ autoIncludeTransferableSkills: true }),
    { autoIncludeTransferableSkills: true }
  );
  assert.deepEqual(applyAccountSkillPreference(analysis, false).autoIncludedSkills, []);
  assert.deepEqual(applyAccountSkillPreference(analysis, true).autoIncludedSkills, ["Troubleshooting"]);
});

test("rejects malformed saved account preferences", () => {
  assert.throws(() => normalizeAccountPreferences({ autoIncludeTransferableSkills: "yes" }));
});
