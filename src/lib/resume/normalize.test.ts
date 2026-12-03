import assert from "node:assert/strict";
import { test } from "node:test";
import { normalizeResolvedResume } from "./normalize";

test("normalizes legacy Gulf resumes with omitted text fields", () => {
  const resume = normalizeResolvedResume(
    {
      format: "gulf",
      name: "Candidate",
      contact: { email: "candidate@example.com" },
      gulfPersonalDetails: { nationality: "Indian" },
      skills: [{ category: "Creative" }],
      experience: [{ company: "Studio", bullets: ["Created campaign assets"] }],
    },
    { format: "gulf", track: "core-ai", domain: "creative", tagline: "Designer", summary: "Summary" },
  );

  assert.equal(resume.format, "gulf");
  assert.equal(resume.tagline, "Designer");
  assert.equal(resume.summary, "Summary");
  assert.equal(resume.gulfPersonalDetails?.nationality, "Indian");
  assert.equal(resume.gulfPersonalDetails?.willingToRelocate, "");
  assert.equal(resume.skills[0].items, "");
  assert.equal(resume.experience[0].title, "");
  assert.equal(resume.experience[0].bullets[0], "Created campaign assets");
});

test("preserves valid evidence provenance while ignoring malformed legacy references", () => {
  const resume = normalizeResolvedResume(
    {
      format: "domestic",
      contact: {},
      evidenceReferences: [
        {
          id: "achievement:role/bullet",
          keyword: "Kubernetes",
          sourceType: "achievement",
          sourceId: "role/bullet",
          sourceLabel: "AI Engineer at Example",
          text: "Deployed Kubernetes services.",
          strength: "direct",
          approvedAt: "2025-01-01T00:00:00.000Z",
          relatedProjectIds: ["project-1"],
        },
        { id: "invalid", sourceType: "unknown" },
      ],
    },
    { format: "domestic" },
  );
  assert.equal(resume.evidenceReferences?.length, 1);
  assert.equal(resume.evidenceReferences?.[0].keyword, "Kubernetes");
  assert.deepEqual(resume.evidenceReferences?.[0].relatedProjectIds, ["project-1"]);
});
