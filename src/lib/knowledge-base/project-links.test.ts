import assert from "node:assert/strict";
import { test } from "node:test";
import { getSeedKnowledgeBase } from "@/lib/knowledge-base";
import {
  filterKnowledgeBaseProjects,
  hasValidClaimPlacement,
  hasValidExperienceProjectSelection,
  experienceIdsForCompany,
  normalizeKnowledgeBaseEntries,
} from "@/lib/knowledge-base/project-links";

test("normalizes missing entry categories without overwriting explicit values", () => {
  const kb = structuredClone(getSeedKnowledgeBase());
  const [experience] = kb.experience;
  assert.ok(experience);
  const [linkedProject, standaloneProject] = kb.projects;
  assert.ok(linkedProject);
  assert.ok(standaloneProject);

  kb.experience = [{ ...experience, category: undefined }];
  kb.projects = [
    { ...linkedProject, category: undefined, experienceIds: [experience.id] },
    { ...standaloneProject, category: undefined, experienceIds: [] },
    { ...standaloneProject, id: "explicit-category", category: "freelance", experienceIds: [] },
  ];

  const normalized = normalizeKnowledgeBaseEntries(kb);
  assert.equal(normalized.experience[0].category, "job");
  assert.equal(normalized.projects[0].category, "job");
  assert.equal(normalized.projects[1].category, "personal-project");
  assert.equal(normalized.projects[2].category, "freelance");
});

test("matches imported company labels to their experience despite punctuation differences", () => {
  const experience = getSeedKnowledgeBase().experience[0];
  assert.ok(experience);
  assert.deepEqual(
    experienceIdsForCompany(experience.company.replace(/\s+/g, ", "), [{ ...experience, company: experience.company }]),
    [experience.id]
  );
  assert.deepEqual(experienceIdsForCompany("A different employer", [experience]), []);
});

test("filters projects by category, experience, and search together", () => {
  const kb = structuredClone(getSeedKnowledgeBase());
  const [experience] = kb.experience;
  assert.ok(experience);
  const projects = [
    { ...kb.projects[0], category: "job" as const, experienceIds: [experience.id] },
    { ...kb.projects[1], category: "personal-project" as const, experienceIds: [] },
  ];

  assert.deepEqual(
    filterKnowledgeBaseProjects(projects, {
      category: "job",
      experienceId: experience.id,
      search: projects[0].name,
    }).map((project) => project.id),
    [projects[0].id]
  );
  assert.deepEqual(
    filterKnowledgeBaseProjects(projects, {
      category: "personal-project",
      experienceId: "all",
      search: "",
    }).map((project) => project.id),
    [projects[1].id]
  );
});

test("allows direct experience evidence when no projects are linked, but validates linked selections", () => {
  const kb = structuredClone(getSeedKnowledgeBase());
  const [experience] = kb.experience;
  const [project] = kb.projects;
  assert.ok(experience);
  assert.ok(project);

  assert.equal(hasValidExperienceProjectSelection([], experience.id, []), true);
  assert.equal(
    hasValidExperienceProjectSelection([{ ...project, experienceIds: [experience.id] }], experience.id, []),
    false
  );
  assert.equal(
    hasValidExperienceProjectSelection(
      [{ ...project, experienceIds: [experience.id] }],
      experience.id,
      [project.id]
    ),
    true
  );
});

test("allows evidence-backed claims without placements while validating project-backed claims", () => {
  const kb = structuredClone(getSeedKnowledgeBase());
  const [experience] = kb.experience;
  const [project] = kb.projects;
  assert.ok(experience);
  assert.ok(project);
  const linkedProjects = [{ ...project, experienceIds: [experience.id] }];

  assert.equal(hasValidClaimPlacement(linkedProjects, undefined, {}, true), true);
  assert.equal(hasValidClaimPlacement(linkedProjects, undefined, {}, false), false);
  assert.equal(hasValidClaimPlacement(linkedProjects, `e|${experience.id}`, {}, false), false);
  assert.equal(
    hasValidClaimPlacement(
      linkedProjects,
      `e|${experience.id}`,
      { [experience.id]: [project.id] },
      false
    ),
    true
  );
});
