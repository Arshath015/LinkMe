import assert from "node:assert/strict";
import { test } from "node:test";
import { createEmptyKnowledgeBase } from "@/lib/knowledge-base";
import {
  applyKnowledgeBaseVisibilityToResume,
  visibleKnowledgeBase,
} from "@/lib/knowledge-base/visibility";
import { computeAtsScore } from "@/lib/matching/ats-score";
import {
  addApprovedEvidenceToResume,
  buildRequirementGapAnalysis,
  evidenceByJdKeyword,
  findKnowledgeBaseEvidence,
} from "@/lib/matching/evidence";
import {
  autoIncludedSkillKeywords,
  ensureKeywordsOnResume,
  ensureClaimedPlacements,
  findClaimEvidence,
  knowledgeBaseCoverage,
  topUpSkillsFromKnowledgeBase,
} from "@/lib/matching/claim";
import type { JDAnalysis, ResolvedResume } from "@/lib/types";

function knowledgeBase() {
  const kb = createEmptyKnowledgeBase();
  kb.experience = [{
    id: "experience-1",
    company: "Example AI",
    location: "",
    startDate: "2021-01",
    endDate: "2022-12",
    endDateLabel: "Dec 2022",
    titleVariants: { default: "AI Engineer" },
    bullets: [{
      id: "achievement-1",
      tags: ["Kubernetes"],
      text: "Owned production model monitoring and Kubernetes deployment.",
      variants: [],
      metrics: [],
    }],
  }];
  kb.projects = [{
    id: "project-1",
    name: "Data platform",
    experienceIds: ["experience-1"],
    stack: ["PostgreSQL", "Kubernetes"],
    tags: ["Kubernetes"],
    text: "Designed a production data platform using PostgreSQL.",
    variants: [],
  }];
  kb.skills = [{ category: "Frontend", domains: ["default"], items: ["React", "Kubernetes"] }];
  kb.education = [{
    degree: "Master of Data Science",
    field: "Data Science",
    detail: "",
    institution: "Example University",
    location: "",
    startYear: 2020,
    endYear: 2022,
  }];
  kb.certifications = [{ name: "AWS Certified Developer Associate", issuer: "AWS", detail: null }];
  return kb;
}

function jd(overrides: Partial<JDAnalysis> = {}): JDAnalysis {
  return {
    jobTitle: "Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "other-international",
    responsibilities: [],
    requiredSkills: [],
    preferredSkills: [],
    atsKeywords: [],
    seniorityLevel: "",
    summary: "",
    ...overrides,
  };
}

const emptyResume: ResolvedResume = {
  format: "domestic",
  domain: "default",
  name: "Candidate",
  tagline: "",
  contact: { phone: "", email: "", linkedin: "", github: "", portfolio: "" },
  summary: "",
  experience: [],
  education: [],
  skills: [],
  projects: [],
  certifications: [],
  includePublications: false,
  includeLeadership: false,
};

test("links keyword evidence to exact achievement and project records", () => {
  const kb = knowledgeBase();
  const achievement = findKnowledgeBaseEvidence(kb, "Kubernetes").find(
    (item) => item.sourceType === "achievement"
  );
  const project = findKnowledgeBaseEvidence(kb, "PostgreSQL").find(
    (item) => item.sourceType === "project"
  );

  assert.ok(achievement);
  assert.equal(achievement.sourceLabel, "AI Engineer at Example AI");
  assert.equal(achievement.text, "Owned production model monitoring and Kubernetes deployment.");
  assert.deepEqual(achievement.relatedProjectIds, ["project-1"]);
  assert.ok(project);
  assert.equal(project.sourceId, "project-1");
  assert.equal(project.text, "Designed a production data platform using PostgreSQL.");
  const skill = findKnowledgeBaseEvidence(kb, "Kubernetes").find((item) => item.sourceType === "skill");
  assert.ok(skill);
  assert.deepEqual(skill.relatedProjectIds, ["project-1"]);
  assert.deepEqual(skill.relatedProjectLabels, ["Data platform"]);
});

test("separates skill-list evidence from documented experience and unrelated gaps", () => {
  const kb = knowledgeBase();
  kb.education[0].detail = "Coursework included Python programming.";
  const coverage = knowledgeBaseCoverage(kb, jd({
    requiredSkills: ["React", "Unsupported cloud platform"],
    atsKeywords: [],
  }));
  assert.deepEqual(coverage.weak, ["React"]);
  assert.deepEqual(coverage.missing, ["Unsupported cloud platform"]);

  const gap = buildRequirementGapAnalysis(kb, jd({
    requiredSkills: ["React", "Python", "Unsupported cloud platform"],
  }));
  assert.equal(gap.requiredSkills[0].status, "partial");
  assert.equal(gap.requiredSkills[0].evidence[0].sourceType, "skill");
  assert.equal(gap.requiredSkills[1].status, "partial");
  assert.equal(gap.requiredSkills[1].evidence[0].sourceType, "education");
  assert.equal(gap.requiredSkills[2].status, "missing");
  assert.deepEqual(gap.requiredSkills[2].evidence, []);
});

test("keeps requirement evidence statuses aligned with GPT have, partial, and not-documented results", () => {
  const kb = knowledgeBase();
  kb.projects[0].text = "Experimented with model fine-tuning and LoRA adaptation.";
  const jd: JDAnalysis = {
    jobTitle: "AI Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "other-international",
    responsibilities: [],
    requiredSkills: ["Kubernetes", "Model fine-tuning", "Engineering recruitment"],
    preferredSkills: [],
    atsKeywords: [],
    candidateKeywordAssessments: [
      {
        keyword: "Kubernetes",
        status: "have",
        reason: "Saved production work explicitly documents Kubernetes deployment.",
        evidence: [{
          sourceId: "achievement:experience-1:achievement-1",
          sourceType: "achievement",
          sourceLabel: "Experience: AI Engineer",
          quote: "Owned production model monitoring and Kubernetes deployment.",
        }],
      },
      {
        keyword: "Model fine-tuning",
        status: "partial",
        reason: "The saved project documents model experimentation but not full fine-tuning ownership.",
        evidence: [{
          sourceId: "project:project-1",
          sourceType: "project",
          sourceLabel: "Project: Data platform",
          quote: "Experimented with model fine-tuning and LoRA adaptation.",
        }],
      },
      {
        keyword: "Engineering recruitment",
        status: "dont-have",
        reason: "No saved evidence documents recruitment.",
        evidence: [],
      },
    ],
    seniorityLevel: "",
    summary: "",
  };

  const gap = buildRequirementGapAnalysis(kb, jd);
  assert.deepEqual(gap.requiredSkills.map(({ requirement, status }) => ({ requirement, status })), [
    { requirement: "Kubernetes", status: "matched" },
    { requirement: "Model fine-tuning", status: "partial" },
    { requirement: "Engineering recruitment", status: "missing" },
  ]);
  assert.equal(gap.requiredSkills[0].evidence[0].text, "Owned production model monitoring and Kubernetes deployment.");
});

test("keeps generic duties and work conditions out of requirement evidence review", () => {
  const kb = knowledgeBase();
  kb.skills = [{
    category: "Cloud",
    domains: ["default"],
    items: ["Azure Cloud Assistance", "Microsoft Azure"],
  }];
  const analysis = jd({
    requiredSkills: ["Azure Cloud Assistance", "Customer Support", "Rotational Shifts"],
    atsKeywords: ["Microsoft Azure", "Phone", "Night Shifts"],
  });

  const gap = buildRequirementGapAnalysis(kb, analysis);
  assert.deepEqual(gap.requiredSkills.map((item) => item.requirement), ["Azure Cloud Assistance"]);
  assert.deepEqual(
    Object.keys(evidenceByJdKeyword(kb, analysis)),
    ["Azure Cloud Assistance", "Microsoft Azure"]
  );
});

test("legacy auto-included phrases do not create ATS evidence", () => {
  const analysis = jd({
    requiredSkills: ["Azure Fundamentals", "Customer Support"],
    autoIncludedSkills: ["Azure Fundamentals", "Customer Support"],
  });

  const gap = buildRequirementGapAnalysis(knowledgeBase(), analysis);
  assert.deepEqual(gap.requiredSkills.map((item) => item.requirement), ["Azure Fundamentals"]);
  assert.equal(gap.requiredSkills[0].status, "missing");
  assert.deepEqual(gap.requiredSkills[0].evidence, []);
});

test("tags and project labels alone do not prove a required skill", () => {
  const kb = knowledgeBase();
  kb.experience[0].bullets[0].text = "Managed a production service.";
  kb.projects[0].name = "Kubernetes platform";
  kb.projects[0].text = "Built a service for internal users.";
  kb.projects[0].stack = [];
  kb.skills = [];
  kb.certifications = [];
  kb.education = [];
  kb.profile.summaryVariants = {};
  kb.profile.taglines = {};

  assert.equal(
    findClaimEvidence(kb, "Kubernetes", { type: "experience", experienceId: "experience-1" }).supported,
    false
  );
  assert.equal(
    findClaimEvidence(kb, "Kubernetes", { type: "project", projectId: "project-1" }).supported,
    false
  );
  assert.deepEqual(knowledgeBaseCoverage(kb, jd({ requiredSkills: ["Kubernetes"], atsKeywords: [] })).missing, [
    "Kubernetes",
  ]);
});

test("evaluates requirement groups and overlapping experience dates separately", () => {
  const kb = knowledgeBase();
  kb.experience.push({
    id: "experience-2",
    company: "Second Employer",
    location: "",
    startDate: "2022-01",
    endDate: "2023-12",
    endDateLabel: "Dec 2023",
    titleVariants: { default: "ML Engineer" },
    bullets: [{
      id: "achievement-2",
      tags: [],
      text: "Owned production model monitoring and Kubernetes deployment.",
      variants: [],
      metrics: [],
    }],
  });
  const gap = buildRequirementGapAnalysis(kb, jd({
    requiredSkills: ["PostgreSQL"],
    preferredSkills: ["React"],
    responsibilities: ["Owned production model monitoring"],
    yearsExperienceRequired: 3,
    educationRequirements: ["Master of Data Science"],
    certificationRequirements: ["AWS Certified Developer Associate"],
  }));

  assert.equal(gap.requiredSkills[0].status, "matched");
  assert.equal(gap.preferredSkills[0].status, "partial");
  assert.deepEqual(gap.responsibilities, []);
  assert.equal(gap.yearsExperience?.estimatedYears, 3);
  assert.equal(gap.yearsExperience?.status, "matched");
  assert.equal(gap.education[0].status, "matched");
  assert.equal(gap.certifications[0].status, "matched");
});

test("hidden sections cannot supply coverage, gap evidence, or restored skills", () => {
  const kb = knowledgeBase();
  kb.sectionVisibility = {
    experience: false,
    projects: false,
    skills: false,
    education: false,
    certifications: false,
  };
  const jdAnalysis = jd({
    requiredSkills: ["Kubernetes", "PostgreSQL", "React", "Master of Data Science"],
    atsKeywords: [],
  });
  const visible = visibleKnowledgeBase(kb);
  assert.deepEqual(visible.experience, []);
  assert.deepEqual(visible.projects, []);
  assert.deepEqual(visible.skills, []);
  assert.deepEqual(knowledgeBaseCoverage(kb, jdAnalysis).missing, jdAnalysis.requiredSkills);
  assert.equal(autoIncludedSkillKeywords(kb, jdAnalysis).length, 0);
  assert.deepEqual(buildRequirementGapAnalysis(kb, jdAnalysis).requiredSkills.map((item) => item.status), [
    "missing", "missing", "missing", "missing",
  ]);
  assert.deepEqual(findKnowledgeBaseEvidence(kb, "Kubernetes"), []);

  const toppedUp = topUpSkillsFromKnowledgeBase(emptyResume, jdAnalysis, kb);
  const confirmed = ensureKeywordsOnResume(emptyResume, ["Kubernetes"], kb);
  assert.deepEqual(toppedUp.skills, []);
  assert.deepEqual(confirmed.skills, []);

  kb.confirmedSkillClaims = [{
    keyword: "Kubernetes",
    evidence: "Owned production model monitoring and Kubernetes deployment.",
    placementType: "experience",
    placementId: "experience-1",
    placementLabel: "Example AI",
    verificationSource: "knowledge-base",
    verifiedAt: "2025-01-01",
  }];
  const content = {
    domain: "default",
    tagline: "",
    summary: "",
    selectedExperience: [],
    selectedProjectIds: [],
    selectedSkillCategories: [],
    includeCertifications: false,
    includePublications: false,
    includeLeadership: false,
    extraBullets: [],
  };
  assert.deepEqual(ensureClaimedPlacements(content, ["Kubernetes"], kb).selectedExperience, []);

  const oldResume = {
    ...emptyResume,
    experience: [{
      title: "AI Engineer",
      company: "Example AI",
      location: "",
      dateRange: "2021 - 2022",
      bullets: ["Kubernetes"],
    }],
    projects: [{ name: "Data platform", stack: "PostgreSQL", text: "PostgreSQL" }],
    skills: [{ category: "Frontend", items: "React" }],
    education: [{ degree: "Master of Data Science", field: null, detail: "", institution: "", location: "", dateRange: "" }],
    certifications: [{ name: "AWS Certified Developer Associate", issuer: "AWS", detail: null }],
  };
  const sanitized = applyKnowledgeBaseVisibilityToResume(oldResume, kb);
  assert.deepEqual(
    computeAtsScore(sanitized, jdAnalysis).matchedKeywords,
    []
  );
});

test("only explicit approval copies exact Knowledge Base source text into a resume", () => {
  const kb = knowledgeBase();
  const evidence = findKnowledgeBaseEvidence(kb, "Kubernetes").find(
    (item) => item.sourceType === "achievement"
  );
  assert.ok(evidence);
  const result = addApprovedEvidenceToResume(emptyResume, kb, [{ id: evidence.id, keyword: "Kubernetes" }]);
  assert.deepEqual(result.applied, ["Kubernetes"]);
  assert.equal(result.resolvedResume.experience[0].bullets[0], kb.experience[0].bullets[0].text);
  assert.equal(result.resolvedResume.evidenceReferences?.[0].sourceId, "experience-1/achievement-1");
  assert.equal(result.resolvedResume.evidenceReferences?.[0].sourceType, "achievement");

  kb.sectionVisibility = { experience: false };
  const hidden = applyKnowledgeBaseVisibilityToResume(result.resolvedResume, kb);
  assert.deepEqual(hidden.experience, []);
  assert.deepEqual(hidden.evidenceReferences, []);
  assert.throws(
    () => addApprovedEvidenceToResume(emptyResume, kb, [{ id: evidence.id, keyword: "Kubernetes" }]),
    /evidence changed/
  );
});
