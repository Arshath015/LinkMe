import assert from "node:assert/strict";
import test from "node:test";
import {
  confirmedKeywordsFromPlacements,
  confirmedPlacementsExistInKnowledgeBase,
  groupClaimsById,
  normalizeConfirmedKeywordPlacementGroups,
  toClaimGroupRequest,
} from "./claim-groups";

test("keeps a shared placement and context note once for a multi-keyword confirmation", () => {
  const groups = normalizeConfirmedKeywordPlacementGroups([{
    keywords: ["Scrapy", "Beautiful Soup", "Selenium"],
    placementType: "experience",
    placementId: "experience-1",
    supportingProjectIds: ["project-1"],
    note: "Used the tools together to collect and validate product data.",
  }]);

  assert.deepEqual(groups, [{
    keywords: ["Scrapy", "Beautiful Soup", "Selenium"],
    placements: [{
      type: "experience",
      experienceId: "experience-1",
      supportingProjectIds: ["project-1"],
    }],
    placementType: "experience",
    placementId: "experience-1",
    supportingProjectIds: ["project-1"],
    note: "Used the tools together to collect and validate product data.",
  }]);
  assert.equal(groups.length, 1);
  assert.equal("note" in groups[0], true);
  assert.deepEqual(toClaimGroupRequest(groups[0]), {
    keywords: ["Scrapy", "Beautiful Soup", "Selenium"],
    placements: [{
      type: "experience",
      experienceId: "experience-1",
      supportingProjectIds: ["project-1"],
    }],
    note: "Used the tools together to collect and validate product data.",
  });
});

test("expands grouped confirmations into deduplicated keywords for generation", () => {
  const groups = normalizeConfirmedKeywordPlacementGroups([{
    keywords: ["Scrapy", "Beautiful Soup", "Selenium"],
    placementType: "project",
    placementId: "project-1",
    note: "Used together for browser-based data collection.",
  }]);

  assert.deepEqual(
    confirmedKeywordsFromPlacements(["Scrapy"], groups),
    ["Scrapy", "Beautiful Soup", "Selenium"]
  );
  assert.deepEqual(
    normalizeConfirmedKeywordPlacementGroups(groups, ["Scrapy", "Beautiful Soup"]),
    [{
      keywords: ["Scrapy", "Beautiful Soup"],
      placements: [{ type: "project", projectId: "project-1" }],
      placementType: "project",
      placementId: "project-1",
      note: "Used together for browser-based data collection.",
    }]
  );
});

test("retains single-keyword confirmation groups for backward-compatible generation metadata", () => {
  const groups = normalizeConfirmedKeywordPlacementGroups([{
    keywords: ["Selenium"],
    placementType: "skills",
  }]);

  assert.deepEqual(groups, [{
    keywords: ["Selenium"],
    placements: [{ type: "skills" }],
    placementType: "skills",
  }]);
  assert.deepEqual(confirmedKeywordsFromPlacements([], groups), ["Selenium"]);
});

test("merges multi-placement claim results for generation while retaining one shared note", () => {
  const note = "Used the tools together for automated data collection.";
  const groups = normalizeConfirmedKeywordPlacementGroups([
    {
      keywords: ["Scrapy", "Selenium"],
      placements: [{ type: "experience", experienceId: "experience-1" }],
      placementType: "experience",
      placementId: "experience-1",
      note,
    },
    {
      keywords: ["Scrapy", "Selenium"],
      placements: [{ type: "experience", experienceId: "experience-2" }],
      placementType: "experience",
      placementId: "experience-2",
      note,
    },
    {
      keywords: ["Scrapy", "Selenium"],
      placements: [{ type: "skills" }],
      placementType: "skills",
      note,
    },
  ]);

  assert.equal(groups.length, 1);
  assert.deepEqual(groups[0].placements, [
    { type: "experience", experienceId: "experience-1" },
    { type: "experience", experienceId: "experience-2" },
    { type: "skills" },
  ]);
  assert.equal(groups[0].note, note);
  assert.deepEqual(toClaimGroupRequest(groups[0])?.placements, groups[0].placements);
  assert.deepEqual(confirmedKeywordsFromPlacements([], groups), ["Scrapy", "Selenium"]);
});

test("generation accepts all existing group placements and rejects a stale target", () => {
  const knowledgeBase = {
    experience: [{ id: "experience-1" }, { id: "experience-2" }],
    projects: [{ id: "project-1", experienceIds: ["experience-1"] }],
  };
  const groups = normalizeConfirmedKeywordPlacementGroups([{
    keywords: ["Scrapy"],
    placements: [
      { type: "experience", experienceId: "experience-1", supportingProjectIds: ["project-1"] },
      { type: "experience", experienceId: "experience-2" },
      { type: "project", projectId: "project-1" },
      { type: "skills" },
    ],
    note: "Used these tools across the work.",
  }]);

  assert.equal(confirmedPlacementsExistInKnowledgeBase(groups[0], knowledgeBase), true);
  assert.equal(
    confirmedPlacementsExistInKnowledgeBase({
      ...groups[0],
      placements: [...groups[0].placements ?? [], { type: "project", projectId: "removed-project" }],
    }, knowledgeBase),
    false
  );
});

test("keeps all members of a bulk confirmation in one application batch", () => {
  const claims = [
    { groupId: "bulk-1", keyword: "Scrapy" },
    { groupId: "bulk-1", keyword: "Beautiful Soup" },
    { groupId: "bulk-1", keyword: "Selenium" },
    { groupId: "single-1", keyword: "Python" },
  ];

  assert.deepEqual(groupClaimsById(claims), [
    [
      { groupId: "bulk-1", keyword: "Scrapy" },
      { groupId: "bulk-1", keyword: "Beautiful Soup" },
      { groupId: "bulk-1", keyword: "Selenium" },
    ],
    [{ groupId: "single-1", keyword: "Python" }],
  ]);
});

test("keeps keywords grouped per target when a claim group spans placements", () => {
  const claims = [
    { groupId: "multi-target", keyword: "Scrapy", target: { type: "experience", experienceId: "exp-1" } },
    { groupId: "multi-target", keyword: "Selenium", target: { type: "experience", experienceId: "exp-1" } },
    { groupId: "multi-target", keyword: "Scrapy", target: { type: "experience", experienceId: "exp-2" } },
    { groupId: "multi-target", keyword: "Scrapy", target: { type: "general" } },
  ];

  assert.deepEqual(groupClaimsById(claims).map((group) => group.map((claim) => claim.keyword)), [
    ["Scrapy", "Selenium"],
    ["Scrapy"],
    ["Scrapy"],
  ]);
});
