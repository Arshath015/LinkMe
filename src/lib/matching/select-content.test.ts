import assert from "node:assert/strict";
import { test } from "node:test";
import { createEmptyKnowledgeBase } from "@/lib/knowledge-base";
import {
  buildExperienceCatalog,
  chooseConciseExperienceWording,
  preserveExperienceContent,
  preserveCoreAiSkillContent,
  preserveProjectContent,
  preserveSkillContent,
} from "@/lib/matching/select-content";
import type { ExperienceEntry, ProjectEntry, SkillCategory } from "@/lib/knowledge-base/types";
import type { JDAnalysis } from "@/lib/types";

const experience: ExperienceEntry = {
  id: "experience-1",
  company: "Example Corp",
  location: "",
  startDate: "2022",
  endDate: null,
  endDateLabel: "Present",
  titleVariants: { default: "Engineer" },
  bullets: [
    { id: "relevant", text: "Relevant accomplishment.", tags: [], variants: [], metrics: [] },
    { id: "other-one", text: "Other accomplishment one.", tags: [], variants: [], metrics: [] },
    { id: "other-two", text: "Other accomplishment two.", tags: [], variants: [], metrics: [] },
    { id: "other-three", text: "Other accomplishment three.", tags: [], variants: [], metrics: [] },
    { id: "other-four", text: "Other accomplishment four.", tags: [], variants: [], metrics: [] },
  ],
};

test("keeps all roles and fills up to four source bullets when the model selects only one", () => {
  const selected = preserveExperienceContent(
    [{ experienceId: experience.id, title: "Engineer", selectedBulletIds: ["relevant"] }],
    [experience],
    "default"
  );

  assert.deepEqual(selected[0].selectedBulletIds, ["relevant", "other-one", "other-two", "other-three"]);
});

test("keeps every experience and supplies four bullets for omitted roles", () => {
  const secondExperience = { ...experience, id: "experience-2" };
  const selected = preserveExperienceContent(
    [
      {
        experienceId: experience.id,
        title: "Engineer",
        selectedBulletIds: ["relevant", "other-one", "other-two"],
      },
      { experienceId: secondExperience.id, title: "Engineer", selectedBulletIds: ["unknown"] },
    ],
    [experience, secondExperience],
    "default"
  );

  assert.deepEqual(selected.map((entry) => entry.experienceId), [experience.id, secondExperience.id]);
  assert.deepEqual(selected[0].selectedBulletIds, ["relevant", "other-one", "other-two", "other-three"]);
  assert.deepEqual(selected[1].selectedBulletIds, ["relevant", "other-one", "other-two", "other-three"]);
});

test("uses every source bullet when a role has fewer than four", () => {
  const shortExperience = { ...experience, bullets: experience.bullets.slice(0, 3) };
  const selected = preserveExperienceContent([], [shortExperience], "default");

  assert.deepEqual(selected[0].selectedBulletIds, ["relevant", "other-one", "other-two"]);
});

test("provides four bullets for each of several roles without a global cap", () => {
  const experiences = Array.from({ length: 4 }, (_, index) => ({
    ...experience,
    id: `experience-${index}`,
  }));
  const selected = preserveExperienceContent([], experiences, "default");

  assert.deepEqual(selected.map((entry) => entry.selectedBulletIds.length), [4, 4, 4, 4]);
});

test("avoids near-duplicate experience bullets while filling with distinct evidence", () => {
  const entry: ExperienceEntry = {
    ...experience,
    bullets: [
      { id: "first", text: "Built Python automation for monthly reporting.", tags: [], variants: [], metrics: [] },
      { id: "duplicate", text: "Built Python automation for monthly reporting.", tags: [], variants: [], metrics: [] },
      { id: "second", text: "Implemented a validation service for customer records.", tags: [], variants: [], metrics: [] },
      { id: "third", text: "Reduced manual review time by 35 percent.", tags: [], variants: [], metrics: ["35 percent"] },
      { id: "fourth", text: "Created deployment dashboards for service health.", tags: [], variants: [], metrics: [] },
    ],
  };
  const selected = preserveExperienceContent(
    [{
      experienceId: entry.id,
      title: "Engineer",
      selectedBulletIds: ["first", "duplicate", "second", "third"],
    }],
    [entry],
    "default"
  );

  assert.deepEqual(selected[0].selectedBulletIds, ["first", "second", "third", "fourth"]);
});

test("keeps otherwise similar bullets when their verified metrics differ", () => {
  const entry: ExperienceEntry = {
    ...experience,
    bullets: [
      { id: "metric-40", text: "Reduced report processing time by 40% using Python automation.", tags: [], variants: [], metrics: ["40%"] },
      { id: "metric-25", text: "Reduced report processing time by 25% using Python automation.", tags: [], variants: [], metrics: ["25%"] },
      { id: "other", text: "Implemented a validation service for customer records.", tags: [], variants: [], metrics: [] },
    ],
  };
  const selected = preserveExperienceContent(
    [{
      experienceId: entry.id,
      title: "Engineer",
      selectedBulletIds: ["metric-40", "metric-25"],
    }],
    [entry],
    "default"
  );

  assert.deepEqual(selected[0].selectedBulletIds, ["metric-40", "metric-25", "other"]);
});

test("prefers a concise stored wording only when its metrics and JD terms remain", () => {
  const canonical = `Built Python automation for monthly report generation across several teams, reducing processing time by 40% while retaining existing approval workflows and audit controls. ${"Additional source detail. ".repeat(12)}`;
  const concise = "Built Python automation for monthly reports, reducing processing time by 40%.";
  const losesMetric = "Built Python automation for monthly reports, reducing processing time.";

  assert.equal(
    chooseConciseExperienceWording(canonical, [concise], canonical, ["40%"], ["Python"]),
    concise
  );
  assert.equal(
    chooseConciseExperienceWording(canonical, [losesMetric], canonical, ["40%"], ["Python"]),
    canonical
  );
});

test("adds only explicitly linked project context to each experience catalog entry", () => {
  const kb = createEmptyKnowledgeBase();
  const secondExperience = { ...experience, id: "experience-2", company: "Other Corp" };
  kb.experience = [experience, secondExperience];
  kb.projects = [
    {
      id: "project-one",
      name: "Reporting Platform",
      experienceIds: [experience.id],
      stack: ["Python", "PostgreSQL"],
      tags: [],
      text: "Automated monthly reporting.",
      variants: [],
    },
    {
      id: "project-two",
      name: "Unrelated Platform",
      experienceIds: [secondExperience.id],
      stack: ["Go"],
      tags: [],
      text: "Built a separate service.",
      variants: [],
    },
  ];

  const catalog = buildExperienceCatalog(kb);
  const firstRole = catalog.slice(catalog.indexOf(`[experienceId: ${experience.id}]`), catalog.indexOf(`[experienceId: ${secondExperience.id}]`));

  assert.match(firstRole, /Reporting Platform \| tools: Python, PostgreSQL/);
  assert.doesNotMatch(firstRole, /Unrelated Platform|tools: Go/);
});

test("keeps only selected skills and removes equivalent aliases", () => {
  const categories: SkillCategory[] = [
    { category: "Cloud", domains: ["default"], items: ["GCP", "Google Cloud Platform", "Terraform"] },
    { category: "Languages", domains: ["default"], items: ["Python", "TypeScript"] },
  ];
  const selected = preserveSkillContent(
    [
      { category: "Cloud", items: ["GCP", "Google Cloud Platform"] },
      { category: "Languages", items: ["TypeScript"] },
    ],
    categories
  );

  assert.deepEqual(selected, [
    { category: "Cloud", items: ["GCP"] },
    { category: "Languages", items: ["TypeScript"] },
  ]);
});

test("keeps core AI/ML skills alongside the selected JD skills", () => {
  const categories: SkillCategory[] = [
    { category: "Agentic AI & LLM Systems", domains: ["ai-engineer"], items: ["LangGraph", "RAG"] },
    { category: "Computer Vision & Deep Learning", domains: ["ml-engineer"], items: ["PyTorch", "OpenCV"] },
    { category: "Cloud & DevOps", domains: ["ai-engineer"], items: ["GCP", "Docker"] },
    { category: "CRM & Sales Automation", domains: ["ai-engineer"], items: ["Bitrix CRM"] },
  ];

  const selected = preserveCoreAiSkillContent(
    [{ category: "Cloud & DevOps", items: ["GCP"] }],
    categories
  );

  assert.deepEqual(selected, [
    { category: "Cloud & DevOps", items: ["GCP"] },
    { category: "Agentic AI & LLM Systems", items: ["LangGraph", "RAG"] },
    { category: "Computer Vision & Deep Learning", items: ["PyTorch", "OpenCV"] },
  ]);
});

test("selects three relevant projects when the model returns fewer and caps the section at four", () => {
  const projects: ProjectEntry[] = [
    { id: "p1", name: "RAG platform", stack: ["GCP"], tags: [], text: "Built a cloud AI assistant.", variants: [] },
    { id: "p2", name: "Cloud AI service", stack: ["GCP"], tags: [], text: "Deployed an AI workload.", variants: [] },
    { id: "p3", name: "AI workflow", stack: ["Python"], tags: [], text: "Automated a cloud workflow.", variants: [] },
    { id: "p4", name: "Portfolio website", stack: ["React"], tags: [], text: "Built a personal website.", variants: [] },
    { id: "p5", name: "Another cloud project", stack: ["GCP"], tags: [], text: "Built cloud tooling.", variants: [] },
  ];
  const jd: JDAnalysis = {
    jobTitle: "AI Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "domestic",
    responsibilities: [],
    requiredSkills: ["Cloud AI"],
    preferredSkills: [],
    atsKeywords: [],
    seniorityLevel: "",
    summary: "",
  };

  assert.deepEqual(preserveProjectContent(["p1"], projects, jd), ["p1", "p2", "p3"]);
  assert.deepEqual(preserveProjectContent(projects.map((project) => project.id), projects, jd), [
    "p1",
    "p2",
    "p3",
    "p4",
  ]);
});
