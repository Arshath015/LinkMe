import assert from "node:assert/strict";
import test from "node:test";
import {
  createKeywordPlacementDraft,
  groupSelectedKeywordPlacementDrafts,
  keywordPlacementDraftsToRequests,
  reconcileKeywordPlacementDrafts,
  ungroupKeywordPlacementDraft,
} from "./keyword-placement-drafts";

test("groups a selected subset while preserving individual placement groups and submits each group", () => {
  const keywords = ["Scrapy", "Beautiful Soup", "Selenium", "Playwright"];
  const initial = reconcileKeywordPlacementDrafts(
    keywords,
    keywords.map((keyword, index) =>
      createKeywordPlacementDraft([keyword], {
        placement: ["e|experience-a", "e|experience-a", "p|project-c", "general"][index],
        note: index < 2 ? "Used together in a shared workflow." : `${keyword} context`,
      })
    )
  );
  const grouped = groupSelectedKeywordPlacementDrafts(initial, ["Scrapy", "Beautiful Soup"]);

  assert.deepEqual(grouped.map((group) => group.keywords.length), [2, 1, 1]);
  const configured = [
    createKeywordPlacementDraft(grouped[0].keywords, {
      placement: "e|experience-a",
      note: "Used together in a shared workflow.",
    }),
    ...grouped.slice(1),
  ];
  const requests = keywordPlacementDraftsToRequests(configured, keywords);
  assert.deepEqual(requests.map((request) => request.keywords), [
    ["Scrapy", "Beautiful Soup"],
    ["Selenium"],
    ["Playwright"],
  ]);
  assert.equal(requests[0].target.type, "experience");
  assert.equal(requests[0].note, "Used together in a shared workflow.");
  assert.equal(requests[1].target.type, "project");
  assert.equal(requests[2].target.type, "general");
});

test("ungroups a combined placement draft into individual groups while retaining its config", () => {
  const grouped = createKeywordPlacementDraft(["A", "B"], {
    placement: "e|experience-a",
    projectMappings: { "experience-a": ["project-a"] },
    note: "Shared context",
  });
  const singles = ungroupKeywordPlacementDraft([grouped], grouped.id);

  assert.deepEqual(singles.map((group) => group.keywords), [["A"], ["B"]]);
  assert.deepEqual(singles.map((group) => group.placement), ["e|experience-a", "e|experience-a"]);
  assert.deepEqual(singles.map((group) => group.note), ["Shared context", "Shared context"]);
  assert.deepEqual(singles[0].projectMappings, { "experience-a": ["project-a"] });
});
