import assert from "node:assert/strict";
import { test } from "node:test";
import {
  areNearDuplicateExperienceBullets,
  isExperienceBulletCoveredByProject,
} from "@/lib/resume/experience-bullets";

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

test("recognizes equivalent digit and spelled-out metrics when detecting duplicates", () => {
  assert.equal(
    areNearDuplicateExperienceBullets(
      "Built Lead Ops AI to consolidate leads from six sources and cut manual handling by 80%.",
      "Built Lead Ops AI to consolidate leads from 6 sources and cut manual handling by 80%."
    ),
    true
  );
});

test("recognizes a rewritten accomplishment already covered by its selected project", () => {
  assert.equal(
    isExperienceBulletCoveredByProject(
      "Developed Lead Ops AI to consolidate leads from six sources, classify them with AI, and route them to teams, reducing manual handling by 80%.",
      "Lead Ops AI. Developed Lead Ops AI, consolidating leads from 6 sources into one database with AI classification and team routing, cutting repetitive manual handling by 80%. Added a lead generation and sales outreach CRM module to find, research, and qualify thousands of leads: bulk imports, ICP filtering, AI research, personalized email drafting, email tracking, and automated follow-ups, taking each lead from discovery to research, outreach, engagement, and follow-up in one platform."
    ),
    true
  );
});
