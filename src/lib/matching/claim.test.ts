import assert from "node:assert/strict";
import { test } from "node:test";
import { createEmptyKnowledgeBase } from "@/lib/knowledge-base";
import { computeAtsScore } from "@/lib/matching/ats-score";
import { canonicalJdKeywordKey } from "@/lib/jd/keywords";
import {
  applyClaim,
  autoIncludedSkillKeywords,
  findClaimEvidence,
  knowledgeBaseCoverage,
  topUpSkillsFromKnowledgeBase,
} from "@/lib/matching/claim";
import type { JDAnalysis, ResolvedResume } from "@/lib/types";

const emptyResume: ResolvedResume = {
  format: "domestic",
  domain: "ai-engineer",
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

const job: JDAnalysis = {
  jobTitle: "AI Engineer",
  company: "",
  location: "",
  isRemote: false,
  region: "other-international",
  responsibilities: [],
  requiredSkills: ["Next.js", "Claude", "Gemini", "Data pipelines", "AI model training", "GPT"],
  preferredSkills: [],
  atsKeywords: ["Cloud deployment", "Kubernetes"],
  seniorityLevel: "",
  summary: "",
};

test("shows supported skill keywords as automatic additions before generation", () => {
  const kb = createEmptyKnowledgeBase();
  kb.skills = [{ category: "Cloud and DevOps", domains: ["default"], items: ["GCP", "Kubernetes"] }];
  const jd: JDAnalysis = {
    ...job,
    requiredSkills: ["Google Cloud Platform (GCP)", "Kubernetes"],
    atsKeywords: ["GCP"],
  };
  const automatic = autoIncludedSkillKeywords(kb, jd);
  assert.ok(automatic.some((keyword) => keyword.toLowerCase().includes("google cloud platform")));
  assert.equal(automatic.some((keyword) => keyword.toLowerCase() === "kubernetes"), true);

  const toppedUp = topUpSkillsFromKnowledgeBase(emptyResume, jd, kb);
  assert.equal(toppedUp.skills.some((skill) => /google cloud platform|gcp/i.test(skill.items)), true);
  assert.equal(toppedUp.skills.some((skill) => /kubernetes/i.test(skill.items)), true);
  const gcpItems = toppedUp.skills
    .flatMap((skill) => skill.items.split(/,\s*/))
    .filter((item) => canonicalJdKeywordKey(item) === "google cloud platform");
  assert.equal(gcpItems.length, 1);
});

test("automatically includes transferable JD skills only in Key Skills", () => {
  const kb = createEmptyKnowledgeBase();
  const jd: JDAnalysis = {
    ...job,
    requiredSkills: [
      "Customer Support",
      "Verbal and written communication",
      "Technical support",
      "Shift flexibility",
    ],
    atsKeywords: ["Troubleshooting"],
    autoIncludedSkills: [
      "Customer Support",
      "Verbal and written communication",
      "Technical support",
      "Troubleshooting",
    ],
  };

  assert.deepEqual(autoIncludedSkillKeywords(kb, jd), jd.autoIncludedSkills);
  const coverage = knowledgeBaseCoverage(kb, jd);
  assert.deepEqual(coverage.weak, ["Troubleshooting"]);
  assert.deepEqual(coverage.missing, []);

  const resume = topUpSkillsFromKnowledgeBase(emptyResume, jd, kb);
  const coreCompetencies = resume.skills.find((skill) => skill.category === "Core Competencies");
  assert.deepEqual(coreCompetencies?.items.split(/,\s*/), jd.autoIncludedSkills);
  assert.deepEqual(resume.experience, []);
});

test("excludes generic job duties from alignment while retaining evidence-backed Azure terms", () => {
  const kb = createEmptyKnowledgeBase();
  kb.skills = [{
    category: "Cloud and DevOps",
    domains: ["default"],
    items: ["Azure Cloud Assistance", "Microsoft Azure"],
  }];
  const jdAnalysis: JDAnalysis = {
    ...job,
    requiredSkills: [
      "Azure Cloud Assistance",
      "Microsoft Azure",
      "Azure Fundamentals",
      "Customer Support",
      "Communication Skills",
      "Rotational Shifts",
      "Phone",
    ],
    atsKeywords: [
      "Cloud Technical Support",
      "IT helpdesk",
      "Escalation Management",
      "Night Shifts",
      "Rotational Week Offs",
    ],
  };

  const coverage = knowledgeBaseCoverage(kb, jdAnalysis);
  assert.deepEqual(coverage.weak, ["Azure Cloud Assistance", "Microsoft Azure"]);
  assert.deepEqual(coverage.missing, ["Azure Fundamentals"]);

  const resume = {
    ...emptyResume,
    skills: [{
      category: "Cloud and DevOps",
      items: "Azure Cloud Assistance, Microsoft Azure",
    }],
  };
  const score = computeAtsScore(resume, jdAnalysis);
  assert.deepEqual(score.matchedKeywords, ["azure cloud assistance", "microsoft azure"]);
  assert.deepEqual(score.missingKeywords, ["azure fundamentals"]);
});

test("uses existing Knowledge Base evidence in Skills without changing experience", async () => {
  const kb = createEmptyKnowledgeBase();
  kb.skills = [{ category: "Cloud and DevOps", domains: ["default"], items: ["Microsoft Azure"] }];

  assert.equal(findClaimEvidence(kb, "Microsoft Azure", { type: "general" }).supported, true);

  const result = await applyClaim(kb, {
    keywords: ["Microsoft Azure"],
    target: { type: "general" },
  });

  assert.equal(result.where, "Skills");
  assert.deepEqual(kb.experience, []);
  assert.deepEqual(kb.skills[0].items, ["Microsoft Azure"]);
});

test("ATS scoring counts acronym and expanded-form aliases only once", () => {
  const resume = {
    ...emptyResume,
    skills: [{ category: "Cloud", items: "Google Cloud Platform" }],
  };
  const jd: JDAnalysis = {
    ...job,
    requiredSkills: ["Google Cloud Platform (GCP)", "GCP"],
    atsKeywords: ["Google Cloud Platform"],
  };

  const score = computeAtsScore(resume, jd);
  assert.equal(score.score, 100);
  assert.deepEqual(score.missingKeywords, []);
  assert.equal(score.matchedKeywords.length, 1);
});

test("matches equivalent GCP and AI workload wording without inflating coverage", () => {
  const kb = createEmptyKnowledgeBase();
  kb.experience = [{
    id: "ai-cloud-role",
    company: "Example Cloud",
    location: "",
    startDate: "2023",
    endDate: null,
    endDateLabel: "Present",
    titleVariants: { default: "AI Engineer" },
    bullets: [{
      id: "ai-cloud-work",
      text: "Developed and deployed AI/ML workloads on GCP, automated cloud infrastructure with Terraform, and containerized services using Docker.",
      tags: [],
      variants: [],
      metrics: [],
    }],
  }];
  kb.skills = [{
    category: "Languages",
    domains: ["default"],
    items: ["English (fluent, Cambridge B1)"],
  }];
  kb.publicationsAndLeadership.languagesAndLicense.languages = [
    { name: "English", level: "Fluent, Cambridge B1" },
  ];

  const jd: JDAnalysis = {
    ...job,
    requiredSkills: [
      "Google Cloud Platform (GCP)",
      "GCP services",
      "AI/ML workloads",
      "AI/ML workload deployment",
      "Cloud infrastructure automation",
      "Containerization",
      "Infrastructure as Code",
      "English proficiency",
      "English C1 proficiency",
    ],
    atsKeywords: ["GCP", "Google Cloud Platform", "AI/ML workload support", "Kubernetes"],
  };
  const coverage = knowledgeBaseCoverage(kb, jd);
  const covered = new Set(coverage.covered.map(canonicalJdKeywordKey));
  const missing = new Set(coverage.missing.map(canonicalJdKeywordKey));

  for (const keyword of [
    "Google Cloud Platform",
    "AI/ML workloads",
    "AI/ML workload deployment",
    "Cloud infrastructure automation",
    "Containerization",
    "Infrastructure as Code",
  ]) {
    assert.ok(covered.has(canonicalJdKeywordKey(keyword)), `${keyword} should be found in experience evidence`);
  }
  assert.ok(coverage.weak.some((keyword) => canonicalJdKeywordKey(keyword) === "english proficiency"));
  assert.ok(missing.has(canonicalJdKeywordKey("English C1 proficiency")));
  assert.equal(coverage.covered.filter((keyword) => canonicalJdKeywordKey(keyword) === "google cloud platform").length, 1);
});
