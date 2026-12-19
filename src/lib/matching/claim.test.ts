import assert from "node:assert/strict";
import { test } from "node:test";
import { createEmptyKnowledgeBase } from "@/lib/knowledge-base";
import { computeAtsScore } from "@/lib/matching/ats-score";
import {
  atsAlignmentCoveragePercent,
  canonicalJdKeywordKey,
  normalizeJdAnalysisKeywords,
  splitJdKeywordsByEvidence,
} from "@/lib/jd/keywords";
import {
  applyClaim,
  autoIncludedSkillKeywords,
  findClaimEvidence,
  knowledgeBaseCoverage,
  partitionClaimEvidence,
  topUpSkillsFromKnowledgeBase,
} from "@/lib/matching/claim";
import { buildRequirementGapAnalysis } from "@/lib/matching/evidence";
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

test("classifies have and partial JD terms as ATS-supported Key Skills without sending them to review", () => {
  const kb = createEmptyKnowledgeBase();
  kb.experience = [{
    id: "ai-role",
    company: "Example Corp",
    location: "",
    startDate: "2023",
    endDate: null,
    endDateLabel: "Present",
    titleVariants: { default: "AI Engineer" },
    bullets: [{
      id: "delivery",
      text: "Delivered AI products to production and commercial environments.",
      tags: [],
      variants: [],
      metrics: [],
    }],
  }];
  kb.projects = [{
    id: "model-adaptation",
    name: "Model Adaptation",
    experienceIds: [],
    stack: ["Python"],
    tags: [],
    text: "Explored LoRA model adaptation and fine-tuning pipelines.",
    variants: [],
  }];
  const jd: JDAnalysis = {
    ...job,
    requiredSkills: [
      "Production AI solutions",
      "Fine-tuning and post-training",
      "Engineering team recruitment",
    ],
    atsKeywords: [],
    candidateKeywordAssessments: [
      {
        keyword: "Production AI solutions",
        status: "have",
        reason: "Saved work directly documents delivery to production and commercial environments.",
        evidence: [{
          sourceId: "achievement:ai-role:delivery",
          sourceType: "achievement",
          sourceLabel: "Experience: AI Engineer",
          quote: "Delivered AI products to production and commercial environments.",
        }],
      },
      {
        keyword: "Fine-tuning and post-training",
        status: "partial",
        reason: "Saved project documents fine-tuning exposure but not post-training delivery.",
        evidence: [{
          sourceId: "project:model-adaptation",
          sourceType: "project",
          sourceLabel: "Project: Model Adaptation",
          quote: "Explored LoRA model adaptation and fine-tuning pipelines.",
        }],
      },
      {
        keyword: "Engineering team recruitment",
        status: "dont-have",
        reason: "No saved evidence documents recruitment or team building.",
        evidence: [],
      },
    ],
  };

  const coverage = knowledgeBaseCoverage(kb, jd);
  const automatic = autoIncludedSkillKeywords(kb, jd);
  const resume = topUpSkillsFromKnowledgeBase(emptyResume, jd, kb);
  const ats = computeAtsScore(resume, jd);

  assert.deepEqual(coverage.covered, ["Production AI solutions"]);
  assert.deepEqual(coverage.weak, ["Fine-tuning and post-training"]);
  assert.deepEqual(coverage.missing, ["Engineering team recruitment"]);
  assert.deepEqual(automatic, ["Production AI solutions", "Fine-tuning and post-training"]);
  assert.deepEqual(
    resume.skills.flatMap((skill) => skill.items.split(/,\s*/)),
    ["Production AI solutions", "Fine-tuning and post-training"]
  );
  assert.equal(ats.score, 67);
  assert.deepEqual(ats.missingKeywords, ["engineering team recruitment"]);
});

test("keeps timed-out candidate keywords unverified instead of treating them as missing", () => {
  const kb = createEmptyKnowledgeBase();
  const jd: JDAnalysis = {
    ...job,
    requiredSkills: ["Python"],
    atsKeywords: [],
    candidateKeywordAssessments: [{
      keyword: "Python",
      status: "unverified",
      reason: "The shared analysis deadline expired.",
      evidence: [],
      verificationIssue: "TIMEOUT",
    }],
  };

  const coverage = knowledgeBaseCoverage(kb, jd);
  const gaps = buildRequirementGapAnalysis(kb, jd);
  const automatic = autoIncludedSkillKeywords(kb, jd);
  const toppedUp = topUpSkillsFromKnowledgeBase(emptyResume, jd, kb);

  assert.deepEqual(coverage, { covered: [], weak: [], missing: [] });
  assert.equal(gaps.requiredSkills.find((item) => item.requirement === "Python")?.status, "unverified");
  assert.deepEqual(automatic, []);
  assert.deepEqual(toppedUp.skills, []);
});

test("does not auto-include generic JD phrases or unsupported skill claims", () => {
  const kb = createEmptyKnowledgeBase();
  const jd: JDAnalysis = {
    ...job,
    requiredSkills: [
      "Customer Support",
      "Excellent verbal and written communication",
      "Ability to explain technical concepts to diverse clients",
      "Customer handling and expectation management",
      "Issue Resolution",
      "Azure Fundamentals",
    ],
    atsKeywords: ["Troubleshooting", "Client Satisfaction", "Cloud environments"],
    autoIncludedSkills: [
      "Customer Support",
      "Excellent verbal and written communication",
      "Azure Fundamentals",
    ],
  };

  assert.deepEqual(autoIncludedSkillKeywords(kb, jd), []);
  const coverage = knowledgeBaseCoverage(kb, jd);
  assert.deepEqual(coverage.weak, []);
  assert.deepEqual(coverage.missing, ["Azure Fundamentals"]);

  const resume = topUpSkillsFromKnowledgeBase(emptyResume, jd, kb);
  assert.deepEqual(resume.skills, []);
  assert.deepEqual(resume.experience, []);

  const score = computeAtsScore(emptyResume, jd);
  assert.equal(score.score, 0);
  assert.deepEqual(score.missingKeywords, ["azure fundamentals"]);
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

test("keeps the pasted support-role phrases out of every resume alignment path", () => {
  const genericPhrases = [
    "Excellent verbal and written communication",
    "Ability to explain technical concepts to diverse clients",
    "Customer handling and expectation management",
    "Customer Support",
    "Issue Resolution",
    "Escalation Management",
    "Client Satisfaction",
    "communication",
    "verbal communication",
    "written communication",
    "Documentation",
    "Troubleshooting",
    "customer handling",
    "technical support",
    "IT helpdesk",
    "cloud environments",
    "client-first solutions",
    "cloud platform",
    "Rotational shifts",
    "Shift flexibility",
  ];
  const jd = normalizeJdAnalysisKeywords({
    ...job,
    requiredSkills: [...genericPhrases, "Azure Fundamentals", "Microsoft Azure", "Azure Cloud Assistance"],
    atsKeywords: genericPhrases,
    autoIncludedSkills: [...genericPhrases, "Azure Fundamentals"],
  });
  const kb = createEmptyKnowledgeBase();
  kb.skills = [{
    category: "Cloud and DevOps",
    domains: ["default"],
    items: ["Microsoft Azure", "Azure Cloud Assistance"],
  }];
  const coverage = knowledgeBaseCoverage(kb, jd);
  const autoIncluded = autoIncludedSkillKeywords(kb, jd);
  const review = splitJdKeywordsByEvidence(
    [...coverage.weak, ...coverage.missing],
    autoIncluded,
    []
  );
  const resume = topUpSkillsFromKnowledgeBase(emptyResume, jd, kb);
  const ats = computeAtsScore(resume, jd);

  assert.deepEqual(jd.requiredSkills, ["Azure Fundamentals", "Microsoft Azure", "Azure Cloud Assistance"]);
  assert.deepEqual(jd.atsKeywords, []);
  assert.deepEqual(jd.autoIncludedSkills, []);
  assert.deepEqual(autoIncluded, ["Microsoft Azure", "Azure Cloud Assistance"]);
  assert.deepEqual(coverage.missing, ["Azure Fundamentals"]);
  assert.deepEqual(review.missing, ["Azure Fundamentals"]);
  assert.deepEqual(review.evidenceReview, []);
  assert.deepEqual(
    resume.skills.flatMap((skill) => skill.items.split(/,\s*/)),
    ["Microsoft Azure", "Azure Cloud Assistance"]
  );
  assert.equal(ats.score, 67);
  assert.deepEqual(ats.missingKeywords, ["azure fundamentals"]);
  assert.equal(
    atsAlignmentCoveragePercent(jd, [...autoIncluded, ...genericPhrases, "stale confirmation"]),
    67
  );
});

test("uses existing Knowledge Base evidence in Skills without changing experience", async () => {
  const kb = createEmptyKnowledgeBase();
  kb.skills = [{ category: "Cloud and DevOps", domains: ["default"], items: ["Microsoft Azure"] }];

  assert.equal(findClaimEvidence(kb, "Microsoft Azure", { type: "general" }).supported, true);

  const result = await applyClaim(kb, {
    keywords: ["Microsoft Azure"],
    target: { type: "general" },
  });

  test("applies multiple related keyword confirmations together to one experience placement", async () => {
    const kb = createEmptyKnowledgeBase();
    kb.experience = [{
      id: "experience-1",
      company: "Example Studio",
      location: "",
      startDate: "2022",
      endDate: null,
      endDateLabel: "Present",
      titleVariants: { default: "Developer" },
      bullets: [{
        id: "bullet-1",
        tags: [],
        text: "Collected product data with Scrapy, Beautiful Soup, and Selenium.",
        variants: [],
        metrics: [],
      }],
    }];
    const keywords = ["Scrapy", "Beautiful Soup", "Selenium"];
    const result = await applyClaim(kb, {
      keywords,
      target: { type: "experience", experienceId: "experience-1" },
      note: "Used together for structured product-data collection.",
    });

    assert.deepEqual(result.keywords, keywords);
    assert.equal(result.where, "Example Studio");
    assert.ok(keywords.every((keyword) => kb.experience[0].bullets[0].tags.includes(keyword)));
    assert.deepEqual(kb.skills.flatMap((category) => category.items), keywords);
  });

  assert.equal(result.where, "Skills");
});

test("separates evidence-backed weak terms from truly missing terms and accepts evidence-backed confirmation", async () => {
  const kb = createEmptyKnowledgeBase();
  kb.skills = [{
    category: "Core Competencies",
    domains: ["default"],
    items: ["Statistics", "Probability fundamentals"],
  }];
  const review = splitJdKeywordsByEvidence(
    ["Statistics", "C/C++", "Probability fundamentals"],
    [],
    ["Statistics", "Probability fundamentals"]
  );

  assert.deepEqual(review.missing, ["C/C++"]);
  assert.deepEqual(review.evidenceReview, ["Statistics", "Probability fundamentals"]);
  assert.equal(findClaimEvidence(kb, "Statistics", { type: "general" }).supported, true);
  const result = await applyClaim(kb, {
    keywords: ["Statistics"],
    target: { type: "general" },
  });
  assert.deepEqual(result.keywords, ["Statistics"]);
  assert.equal(result.where, "Skills");
  assert.deepEqual(kb.experience, []);
  assert.deepEqual(kb.skills[0].items, ["Statistics", "Probability fundamentals"]);
});

test("requires a factual note when a Skills claim has no supporting source", () => {
  const claim = {
    keyword: "ETL pipeline development",
    target: { type: "general" as const },
    evidence: { supported: false, evidence: "" },
  };
  const pending = partitionClaimEvidence([claim], () => "Skills section");
  assert.deepEqual(pending.needsContext, ["ETL pipeline development"]);
  assert.deepEqual(pending.unsupportedPlacements, [
    { keyword: "ETL pipeline development", placement: "Skills section" },
  ]);

  const supported = partitionClaimEvidence(
    [{ ...claim, evidence: { supported: true, evidence: "ETL pipeline development" } }],
    () => "Skills section"
  );
  assert.deepEqual(supported.needsContext, []);
  assert.equal(supported.readyToApply.length, 1);
});

test("accepts user-confirmed Skills claims backed by related Knowledge Base sources", () => {
  const kb = createEmptyKnowledgeBase();
  kb.projects = [
    {
      id: "full-stack-project",
      name: "Web application",
      experienceIds: [],
      stack: ["React", "Node.js"],
      tags: [],
      text: "Developed full-stack applications using React and Node.js.",
      variants: [],
    },
    {
      id: "etl-project",
      name: "Data pipeline",
      experienceIds: [],
      stack: ["Python"],
      tags: [],
      text: "Developed an ETL pipeline for data processing.",
      variants: [],
    },
  ];

  for (const keyword of ["Full-stack programming", "ETL pipeline development"]) {
    const evidence = findClaimEvidence(kb, keyword, { type: "general" });
    assert.equal(evidence.supported, true, `${keyword} should accept its related source after confirmation`);
    assert.match(evidence.evidence, /Web application|Data pipeline/);
  }

  assert.equal(findClaimEvidence(createEmptyKnowledgeBase(), "ETL pipeline development", { type: "general" }).supported, false);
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
