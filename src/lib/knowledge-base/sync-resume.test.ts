import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import { createEmptyKnowledgeBase, getKnowledgeBase, updateKnowledgeBase } from "@/lib/knowledge-base";
import {
  attachResumeSourceMap,
  synchronizeResumeEditsToKnowledgeBase,
} from "@/lib/knowledge-base/sync-resume";
import { mergeImportedProjects } from "@/lib/knowledge-base/import-resume";
import { resolveResume } from "@/lib/resume/resolve";
import type { ExperienceEntry, ProjectEntry } from "@/lib/knowledge-base/types";
import type { GenerationRecord, ResumeContent } from "@/lib/types";

function record(id: string): GenerationRecord {
  return {
    id,
    versionNumber: 1,
    createdAt: new Date().toISOString(),
    jobTitle: "AI Engineer",
    company: "Example",
    format: "domestic",
    track: "core-ai",
    domain: "default",
    jdRawText: "",
    additionalInfo: "",
    jdAnalysis: {
      jobTitle: "AI Engineer",
      company: "Example",
      location: "",
      isRemote: false,
      region: "domestic",
      responsibilities: [],
      requiredSkills: [],
      preferredSkills: [],
      atsKeywords: [],
      seniorityLevel: "",
      summary: "",
    },
    resumeContent: {
      domain: "default",
      tagline: "Original role",
      summary: "Original profile summary",
      selectedExperience: [{
        experienceId: "experience-1",
        title: "Engineer",
        selectedBulletIds: ["bullet-1"],
      }],
      selectedProjectIds: ["project-1"],
      selectedSkillCategories: [{ category: "Engineering", items: ["Python", "SQL"] }],
      includeCertifications: false,
      includePublications: false,
      includeLeadership: false,
      extraBullets: [],
    },
    resolvedResume: {
      format: "domestic",
      track: "core-ai",
      domain: "default",
      name: "Candidate",
      tagline: "Original role",
      contact: { phone: "", email: "", linkedin: "", github: "", portfolio: "" },
      summary: "Original profile summary",
      experience: [{
        title: "Engineer",
        company: "Example",
        location: "",
        dateRange: "",
        bullets: ["Built ML systems"],
        sourceExperienceId: "experience-1",
        sourceBulletIds: ["bullet-1"],
      }],
      education: [],
      skills: [{
        category: "Engineering",
        items: "Python, SQL",
        sourceCategory: "Engineering",
      }],
      projects: [{
        name: "Ranking Platform",
        stack: "Python",
        text: "Built ranking service",
        sourceProjectId: "project-1",
      }],
      certifications: [],
      includePublications: false,
      includeLeadership: false,
    },
    hasCoverLetter: false,
    coverLetterParagraphs: [],
    atsScore: 80,
    missingKeywords: [],
  };
}

function experience(): ExperienceEntry {
  return {
    id: "experience-1",
    company: "Example",
    location: "",
    startDate: "2020-01",
    endDate: null,
    endDateLabel: "Present",
    titleVariants: { default: "Engineer" },
    bullets: [{
      id: "bullet-1",
      tags: [],
      text: "Built ML systems",
      variants: ["Delivered ML systems"],
      metrics: [],
    }],
  };
}

function project(): ProjectEntry {
  return {
    id: "project-1",
    name: "Ranking Platform",
    stack: ["Python"],
    tags: [],
    text: "Built ranking service",
    variants: ["Developed a ranking service"],
  };
}

test("sync applies only uniquely mapped, already-supported edits and stays account scoped", async () => {
  const scope = randomUUID();
  const otherScope = randomUUID();
  const scopePath = path.join(process.cwd(), ".data", "users", scope);
  const otherPath = path.join(process.cwd(), ".data", "users", otherScope);
  try {
    const kb = createEmptyKnowledgeBase("Candidate", "candidate@example.com");
    kb.profile.summaryVariants.default = "Original profile summary";
    kb.profile.summaryVariants.alternate = "Supported alternate summary";
    kb.profile.taglines.default = "Original role";
    kb.profile.taglines.alternate = "Supported alternate role";
    kb.experience.push(experience());
    kb.projects.push(project());
    kb.skills.push({
      category: "Engineering",
      domains: ["ai-engineering"],
      items: ["Python", "SQL", "Rust"],
    });
    await updateKnowledgeBase(kb, "core-ai", scope);
    await updateKnowledgeBase(
      createEmptyKnowledgeBase("Other Candidate", "other@example.com"),
      "core-ai",
      otherScope
    );

    const previous = record(randomUUID());
    const updated = structuredClone(previous);
    updated.resolvedResume.summary = "Supported alternate summary";
    updated.resolvedResume.tagline = "Supported alternate role";
    updated.resolvedResume.experience[0].bullets[0] = "Delivered ML systems";
    updated.resolvedResume.projects[0].text = "Developed a ranking service";
    updated.resolvedResume.skills[0].items = "SQL, UnverifiedTool";

    const result = await synchronizeResumeEditsToKnowledgeBase(previous, updated, scope);
    const saved = await getKnowledgeBase("core-ai", scope);
    assert.equal(result.updated, 5);
    assert.ok(result.skipped.some((message) => message.includes("New skills")));
    assert.equal(saved.profile.summaryVariants.default, "Supported alternate summary");
    assert.equal(saved.profile.taglines.default, "Supported alternate role");
    assert.equal(saved.experience[0].bullets[0].text, "Delivered ML systems");
    assert.equal(saved.projects[0].text, "Developed a ranking service");
    assert.deepEqual(saved.skills[0].items, ["SQL", "Rust"]);
    assert.equal((await getKnowledgeBase("core-ai", otherScope)).experience.length, 0);
  } finally {
    await Promise.all([
      rm(scopePath, { recursive: true, force: true }),
      rm(otherPath, { recursive: true, force: true }),
    ]);
  }
});

test("source maps for legacy resume records are attached only when bullet alignment is unambiguous", () => {
  const kb = createEmptyKnowledgeBase();
  kb.experience.push(experience());
  kb.projects.push(project());
  kb.skills.push({ category: "Engineering", domains: [], items: ["Python", "SQL"] });
  const legacy = record(randomUUID());
  delete legacy.resolvedResume.experience[0].sourceExperienceId;
  delete legacy.resolvedResume.experience[0].sourceBulletIds;
  delete legacy.resolvedResume.projects[0].sourceProjectId;
  delete legacy.resolvedResume.skills[0].sourceCategory;

  const mapped = attachResumeSourceMap(legacy, kb);
  assert.equal(mapped.resolvedResume.experience[0].sourceExperienceId, "experience-1");
  assert.deepEqual(mapped.resolvedResume.experience[0].sourceBulletIds, ["bullet-1"]);
  assert.equal(mapped.resolvedResume.projects[0].sourceProjectId, "project-1");
  assert.equal(mapped.resolvedResume.skills[0].sourceCategory, "Engineering");

  mapped.resolvedResume.experience[0].bullets.push("An unmatched bullet");
  const ambiguous = attachResumeSourceMap(mapped, kb);
  assert.deepEqual(ambiguous.resolvedResume.experience[0].sourceBulletIds, [null, null]);
});

test("hidden Knowledge Base sections cannot receive synchronized edits", async () => {
  const scope = randomUUID();
  const scopePath = path.join(process.cwd(), ".data", "users", scope);
  try {
    const kb = createEmptyKnowledgeBase("Candidate", "candidate@example.com");
    kb.experience.push(experience());
    kb.sectionVisibility = { experience: false };
    await updateKnowledgeBase(kb, "core-ai", scope);

    const previous = record(randomUUID());
    const updated = structuredClone(previous);
    updated.resolvedResume.experience[0].bullets[0] = "Delivered ML systems";
    const result = await synchronizeResumeEditsToKnowledgeBase(previous, updated, scope);
    const saved = await getKnowledgeBase("core-ai", scope);

    assert.equal(result.updated, 0);
    assert.ok(result.skipped.some((message) => message.includes("hidden")));
    assert.equal(saved.experience[0].bullets[0].text, "Built ML systems");
  } finally {
    await rm(scopePath, { recursive: true, force: true });
  }
});

test("restructured source bullets keep provenance without blocking unrelated supported edits", async () => {
  const scope = randomUUID();
  const scopePath = path.join(process.cwd(), ".data", "users", scope);
  try {
    const kb = createEmptyKnowledgeBase("Candidate", "candidate@example.com");
    const entry = experience();
    entry.bullets.push({
      id: "bullet-2",
      tags: [],
      text: "Built reporting automation",
      variants: ["Delivered reporting automation"],
      metrics: [],
    });
    kb.experience.push(entry);
    await updateKnowledgeBase(kb, "core-ai", scope);

    const previous = record(randomUUID());
    previous.resolvedResume.experience[0].bullets = [
      "Built a focused first accomplishment.",
      "Built a focused second accomplishment.",
      "Built reporting automation",
    ];
    previous.resolvedResume.experience[0].sourceBulletIds = ["bullet-1", "bullet-1", "bullet-2"];
    const updated = structuredClone(previous);
    updated.resolvedResume.experience[0].bullets[1] = "Edited focused second accomplishment.";
    updated.resolvedResume.experience[0].bullets[2] = "Delivered reporting automation";

    const result = await synchronizeResumeEditsToKnowledgeBase(previous, updated, scope);
    const saved = await getKnowledgeBase("core-ai", scope);

    assert.equal(result.updated, 1);
    assert.ok(result.skipped.some((message) => message.includes("shared across multiple output bullets")));
    assert.equal(saved.experience[0].bullets[0].text, "Built ML systems");
    assert.equal(saved.experience[0].bullets[1].text, "Delivered reporting automation");
  } finally {
    await rm(scopePath, { recursive: true, force: true });
  }
});

test("project links survive analysis enrichment, Knowledge Base reload, and resume resolution", async () => {
  const scope = randomUUID();
  const scopePath = path.join(process.cwd(), ".data", "users", scope);
  try {
    const kb = createEmptyKnowledgeBase("Candidate", "candidate@example.com");
    const savedExperience = experience();
    const savedProject: ProjectEntry = {
      ...project(),
      experienceIds: [savedExperience.id],
    };
    kb.experience.push(savedExperience);
    kb.projects.push(savedProject);
    await updateKnowledgeBase(kb, "core-ai", scope);

    const loadedForAnalysis = await getKnowledgeBase("core-ai", scope);
    assert.deepEqual(loadedForAnalysis.experience[0].linkedProjectIds, [savedProject.id]);

    const extractedProject: ProjectEntry = {
      ...savedProject,
      id: "temporary-extraction-id",
      experienceIds: [],
      text: "A newer analysis description for the ranking platform.",
    };
    loadedForAnalysis.projects = mergeImportedProjects(loadedForAnalysis.projects, [extractedProject]);
    await updateKnowledgeBase(loadedForAnalysis, "core-ai", scope);

    const loadedForGeneration = await getKnowledgeBase("core-ai", scope);
    assert.equal(loadedForGeneration.projects[0].id, savedProject.id);
    assert.deepEqual(loadedForGeneration.projects[0].experienceIds, [savedExperience.id]);
    assert.deepEqual(loadedForGeneration.experience[0].linkedProjectIds, [savedProject.id]);

    const resumeContent: ResumeContent = {
      domain: "default",
      tagline: "",
      summary: "",
      selectedExperience: [{
        experienceId: savedExperience.id,
        title: "Engineer",
        selectedBulletIds: ["bullet-1"],
      }],
      selectedProjectIds: [savedProject.id],
      selectedSkillCategories: [],
      includeCertifications: false,
      includePublications: false,
      includeLeadership: false,
      extraBullets: [],
    };
    const resolved = await resolveResume(resumeContent, "domestic", "core-ai", scope);
    assert.equal(resolved.projects[0].sourceProjectId, savedProject.id);
    assert.deepEqual(
      (await getKnowledgeBase("core-ai", scope)).experience[0].linkedProjectIds,
      [savedProject.id]
    );
  } finally {
    await rm(scopePath, { recursive: true, force: true });
  }
});
