import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

test("Career Intelligence dismiss and restore controls persist through the account-scoped API", async () => {
  const component = await readFile("src/components/app/career-intelligence.tsx", "utf8");
  const route = await readFile("src/app/api/career-intelligence/resume-options/route.ts", "utf8");

  assert.match(component, /onClick=\{\(\) => void dismissResumeOption\(option\)\}/);
  assert.match(component, /JSON\.stringify\(\{ action: "dismiss", resumeId \}\)/);
  assert.match(component, /Restore dismissed \(\{dismissedCount\}\)/);
  assert.match(component, /JSON\.stringify\(\{ action: "restore" \}\)/);
  assert.match(route, /resumeOptions: allOptions\.filter\(\(option\) => !dismissed\.has\(careerResumeKey\(option\)\)\)/);
  assert.match(route, /await dismissResumeVersion\(account\.dataScope, input\.resumeId\)/);
  assert.match(route, /await restoreDismissedResumeVersions\(account\.dataScope\)/);
});
