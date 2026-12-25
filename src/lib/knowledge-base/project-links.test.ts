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
    true
  );
  assert.equal(
    hasValidExperienceProjectSelection(
      [{ ...project, experienceIds: [experience.id] }],
      experience.id,
      [project.id]
    ),
    true
  );
  assert.equal(
    hasValidExperienceProjectSelection(
      [{ ...project, experienceIds: [experience.id] }],
      experience.id,
      ["unlinked-project"]
    ),
    false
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
  assert.equal(hasValidClaimPlacement(linkedProjects, `e|${experience.id}`, {}, false), true);
  assert.equal(
    hasValidClaimPlacement(
      linkedProjects,
      `e|${experience.id}`,
      {},
      false
    ),
    true
  );
  assert.equal(
    hasValidClaimPlacement(
      linkedProjects,
      `b|${experience.id}|another-experience`,
      {},
      false
    ),
    true
  );
  assert.equal(
    hasValidClaimPlacement(
      linkedProjects,
      `e|${experience.id}`,
      { [experience.id]: ["unlinked-project"] },
      false
    ),
    false
  );
});

test("keeps all-experience placements valid when most experiences have no linked projects", () => {
  const experiences = Array.from({ length: 4 }, (_, index) => ({
    id: `experience-${index + 1}`,
    company: `Company ${index + 1}`,
  }));
  const projects = [{
    ...structuredClone(getSeedKnowledgeBase().projects[0]),
    id: "linked-project",
    experienceIds: ["experience-2"],
  }];
  const placement = `b|${experiences.map((experience) => experience.id).join("|")}`;

  assert.equal(hasValidClaimPlacement(projects, placement, {}, false), true);
  assert.equal(
    hasValidClaimPlacement(projects, placement, { "experience-2": ["linked-project"] }, false),
    true
  );
  assert.equal(
    hasValidClaimPlacement(projects, placement, { "experience-2": ["other-project"] }, false),
    false
  );
});

test("validates each selected placement in a group", () => {
  const experiences = ["experience-one", "experience-two"];
  const projects = [{
    ...structuredClone(getSeedKnowledgeBase().projects[0]),
    id: "linked-project",
    experienceIds: [experiences[0]],
  }];
  const placements = [`e|${experiences[0]}`, `e|${experiences[1]}`, "general"];

  assert.equal(hasValidClaimPlacement(projects, placements, {}, false), true);
  assert.equal(
    hasValidClaimPlacement(
      projects,
      placements,
      { [experiences[0]]: ["not-linked"] },
      false
    ),
    false
  );
});

test("migrates stable and title-based project references onto canonical project IDs", () => {
  const kb = structuredClone(getSeedKnowledgeBase());
  const [experience] = kb.experience;
  assert.ok(experience);
  const project = {
    ...kb.projects[0],
    id: "canonical-project-id",
    name: "ControlNet fine-tuning for line-art",
    experienceIds: [],
  };
  const legacyExperience = {
    ...experience,
    linkedProjects: ["ControlNet fine tuning for line art"],
  };
  const normalized = normalizeKnowledgeBaseEntries({
    ...kb,
    experience: [legacyExperience],
    projects: [project],
  });

  assert.deepEqual(normalized.experience[0].linkedProjectIds, [project.id]);
  assert.deepEqual(normalized.projects[0].experienceIds, [experience.id]);
  assert.equal(normalized.projects[0].experienceReferences?.[0]?.experienceId, experience.id);
});

test("restores project links by stable company/title/date reference after an experience ID changes", () => {
  const kb = structuredClone(getSeedKnowledgeBase());
  const [experience] = kb.experience;
  assert.ok(experience);
  const [sourceProject] = kb.projects;
  assert.ok(sourceProject);
  const linked = normalizeKnowledgeBaseEntries({
    ...kb,
    experience: [{ ...experience, id: "old-experience-id" }],
    projects: [{
      ...sourceProject,
      id: "stable-project-id",
      experienceIds: ["old-experience-id"],
    }],
  });
  const replacementExperience = { ...experience, id: "new-experience-id" };
  const restored = normalizeKnowledgeBaseEntries({
    ...linked,
    experience: [replacementExperience],
  });

  assert.deepEqual(restored.experience[0].linkedProjectIds, ["stable-project-id"]);
  assert.deepEqual(restored.projects[0].experienceIds, ["new-experience-id"]);
});

test("migrates stale experience IDs using explicit company metadata in legacy project subtitles", () => {
  const kb = structuredClone(getSeedKnowledgeBase());
  const [experience] = kb.experience;
  assert.ok(experience);
  const replacementExperience = { ...experience, id: "replacement-experience-id" };
  const legacyProject = {
    ...kb.projects[0],
    id: "legacy-project-id",
    subtitle: `Project delivered at ${experience.company}`,
    experienceIds: ["expired-experience-id"],
    experienceReferences: [],
  };
  const normalized = normalizeKnowledgeBaseEntries({
    ...kb,
    experience: [replacementExperience],
    projects: [legacyProject],
  });

  assert.deepEqual(normalized.projects[0].experienceIds, [replacementExperience.id]);
  assert.deepEqual(normalized.experience[0].linkedProjectIds, [legacyProject.id]);
});
