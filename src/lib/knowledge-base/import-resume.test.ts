import assert from "node:assert/strict";
import { test } from "node:test";
import { createEmptyKnowledgeBase, hasResumeContent } from "@/lib/knowledge-base";
import {
  experienceProjectExtractionFingerprint,
  experiencesNeedingProjectExtraction,
  mergeImportedProjects,
} from "@/lib/knowledge-base/import-resume";
import type { ExperienceEntry, ProjectEntry } from "@/lib/knowledge-base/types";

test("a new account starts with empty resume sections and its own identity", () => {
  const knowledgeBase = createEmptyKnowledgeBase("Example Candidate", "candidate@example.com");

  assert.equal(knowledgeBase.profile.name, "Example Candidate");
  assert.equal(knowledgeBase.profile.contact.email, "candidate@example.com");
  assert.deepEqual(knowledgeBase.experience, []);
  assert.deepEqual(knowledgeBase.projects, []);
  assert.deepEqual(knowledgeBase.skills, []);
  assert.deepEqual(knowledgeBase.education, []);
  assert.deepEqual(knowledgeBase.certifications, []);
  assert.equal(hasResumeContent(knowledgeBase), false);
});

test("resume analysis is enabled only after a factual section is present", () => {
  const knowledgeBase = createEmptyKnowledgeBase();
  knowledgeBase.skills.push({ category: "Languages", domains: [], items: ["TypeScript"] });

  assert.equal(hasResumeContent(knowledgeBase), true);
});

test("keeps an imported project linked to the experience identified by AI extraction", () => {
  const sourceProject: ProjectEntry = {
    id: "source-project",
    name: "Nexus Flow",
    experienceIds: [],
    stack: ["TypeScript"],
    tags: [],
    text: "Built the Nexus Flow platform.",
    variants: [],
    category: "personal-project",
  };
  const modelProject: ProjectEntry = {
    id: "model-project",
    name: "Nexus Flow Platform",
    experienceIds: ["experience-1"],
    stack: ["React"],
    tags: ["SaaS"],
    text: "Worked on the platform at Acme.",
    variants: [],
    category: "job",
  };

  const [project] = mergeImportedProjects([sourceProject], [modelProject]);
  assert.ok(project);
  assert.equal(project.id, sourceProject.id);
  assert.deepEqual(project.experienceIds, ["experience-1"]);
  assert.equal(project.category, "job");
  assert.deepEqual(project.stack, ["TypeScript", "React"]);
});

test("does not erase saved project-experience links when a same-title extraction has no link", () => {
  const savedProject: ProjectEntry = {
    id: "stable-project-id",
    name: "STAMP OS",
    experienceIds: ["stampsize-experience"],
    stack: ["Python"],
    tags: ["core"],
    text: "Built the STAMP OS orchestration system.",
    variants: [],
    category: "job",
  };
  const incompleteExtraction: ProjectEntry = {
    id: "new-model-id",
    name: "STAMP OS",
    experienceIds: [],
    stack: ["CLIP"],
    tags: [],
    text: "AI orchestration for fashion catalogs.",
    variants: [],
  };

  const [merged] = mergeImportedProjects([savedProject], [incompleteExtraction]);

  assert.ok(merged);
  assert.equal(merged.id, savedProject.id);
  assert.deepEqual(merged.experienceIds, ["stampsize-experience"]);
  assert.equal(merged.category, "job");
  assert.deepEqual(merged.stack, ["Python", "CLIP"]);
});

test("retries project extraction only when experience evidence changes", () => {
  const experience: ExperienceEntry = {
    id: "experience-1",
    company: "Example Corp",
    location: "",
    startDate: "2022",
    endDate: null,
    endDateLabel: "Present",
    titleVariants: { default: "Engineer" },
    bullets: [{ id: "bullet-1", text: "Built an internal platform.", tags: [], variants: [], metrics: [] }],
  };
  const knowledgeBase = createEmptyKnowledgeBase();
  knowledgeBase.experience = [experience];
  knowledgeBase.projects = [
    {
      id: "existing-project",
      name: "Existing Project",
      experienceIds: [experience.id],
      stack: [],
      tags: [],
      text: "Evidence already linked to this role.",
      variants: [],
      category: "job",
    },
  ];

  assert.deepEqual(experiencesNeedingProjectExtraction(knowledgeBase), [experience]);
  knowledgeBase.experienceProjectExtractionFingerprints = {
    [experience.id]: experienceProjectExtractionFingerprint(experience),
  };
  assert.deepEqual(experiencesNeedingProjectExtraction(knowledgeBase), []);

  experience.bullets[0].text = "Built an internal platform and automated deployment.";
  assert.deepEqual(experiencesNeedingProjectExtraction(knowledgeBase), [experience]);
});
