import assert from "node:assert/strict";
import test from "node:test";
import {
  confirmedKeywordsFromPlacements,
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
    placementType: "experience",
    placementId: "experience-1",
    supportingProjectIds: ["project-1"],
    note: "Used the tools together to collect and validate product data.",
  }]);
  assert.equal(groups.length, 1);
  assert.equal("note" in groups[0], true);
  assert.deepEqual(toClaimGroupRequest(groups[0]), {
    keywords: ["Scrapy", "Beautiful Soup", "Selenium"],
    target: { type: "experience", experienceId: "experience-1" },
    note: "Used the tools together to collect and validate product data.",
    supportingProjectIds: ["project-1"],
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

  assert.deepEqual(groups, [{ keywords: ["Selenium"], placementType: "skills" }]);
  assert.deepEqual(confirmedKeywordsFromPlacements([], groups), ["Selenium"]);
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
