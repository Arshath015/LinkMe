import assert from "node:assert/strict";
import { test } from "node:test";
import {
  atsAlignmentCoveragePercent,
  atsAlignmentKeywords,
  filterJdAlignmentKeywords,
  keywordMatchScore,
  MAX_JD_ALIGNMENT_KEYWORDS,
  normalizeJdAnalysisKeywords,
  splitJdKeywordsByEvidence,
  uniqueJdKeywords,
} from "@/lib/jd/keywords";
import type { JDAnalysis } from "@/lib/types";

test("deduplicates JD aliases and separates the cloud-infrastructure concept", () => {
  assert.deepEqual(
    uniqueJdKeywords([
      "Google Cloud Platform (GCP)",
      "GCP",
      "Google Cloud Platform",
      "Google Cloud Platform services",
      "GCP services",
      "GCP services and cloud infrastructure",
      "English proficiency C1",
      "English C1",
      "AI/ML workload support",
      "AI/ML workloads",
    ]),
    ["Google Cloud Platform (GCP)", "Cloud infrastructure", "English proficiency C1", "AI/ML workloads"]
  );
});

test("removes duplicate aliases across JD required and ATS keyword lists", () => {
  const analysis: JDAnalysis = {
    jobTitle: "Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "other-international",
    responsibilities: [],
    requiredSkills: ["GCP", "English C1"],
    preferredSkills: [],
    atsKeywords: ["Google Cloud Platform (GCP)", "English proficiency C1", "Kubernetes"],
    seniorityLevel: "",
    summary: "",
  };

  const normalized = normalizeJdAnalysisKeywords(analysis);
  assert.deepEqual(normalized.requiredSkills, ["Google Cloud Platform (GCP)", "English proficiency C1"]);
  assert.deepEqual(normalized.atsKeywords, ["Kubernetes"]);
});

test("caps the combined required and ATS keyword lists and retrieves normalized synonyms", () => {
  const analysis: JDAnalysis = {
    jobTitle: "Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "other-international",
    responsibilities: [],
    requiredSkills: Array.from({ length: 40 }, (_, index) => `JD Skill ${index}`),
    preferredSkills: [],
    atsKeywords: ["Terraform", "Kubernetes"],
    seniorityLevel: "",
    summary: "",
  };
  const normalized = normalizeJdAnalysisKeywords(analysis);

  assert.equal(
    normalized.requiredSkills.length + normalized.atsKeywords.length,
    MAX_JD_ALIGNMENT_KEYWORDS
  );
  assert.equal(atsAlignmentKeywords(normalized).length, MAX_JD_ALIGNMENT_KEYWORDS);
  assert.equal(keywordMatchScore("Large Language Models", "Built LLM-powered applications."), 1);
  assert.equal(keywordMatchScore("RAG", "retrieval-augmented generation pipeline"), 1);
  assert.equal(keywordMatchScore("Fine-tuning", "Explored model adaptation with LoRA."), 1);
  assert.equal(keywordMatchScore("Python", "Built JavaScript applications."), 0);
});

test("removes broad fragments when a specific AI competency is already listed", () => {
  const analysis: JDAnalysis = {
    jobTitle: "AI Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "other-international",
    responsibilities: [],
    requiredSkills: [
      "AI models",
      "AI model adaptation",
      "deployment",
      "AI model deployment",
      "fine-tuning techniques",
    ],
    preferredSkills: [],
    atsKeywords: ["fine-tuning", "RAG"],
    seniorityLevel: "",
    summary: "",
  };

  const normalized = normalizeJdAnalysisKeywords(analysis);
  assert.deepEqual(normalized.requiredSkills, [
    "AI model adaptation",
    "AI model deployment",
    "AI model tuning",
  ]);
  assert.deepEqual(normalized.atsKeywords, ["RAG"]);
  assert.deepEqual(atsAlignmentKeywords(analysis), [
    "AI model adaptation",
    "AI model deployment",
    "AI model tuning",
    "RAG",
  ]);
});

test("collapses overlapping compound requirements into one concise alignment term", () => {
  const analysis: JDAnalysis = {
    jobTitle: "AI Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "other-international",
    responsibilities: [],
    requiredSkills: [
      "AI model deployment",
      "AI solution production",
      "production",
      "Fine-tuning and post-training techniques for domain adaptation",
      "fine-tuning",
      "post-training techniques",
      "domain adaptation",
      "Scalable architecture design for AI models, RAG and AI agents",
      "scalable architectures",
      "Rapid prototyping and coding demos",
      "rapid prototyping",
      "coding",
      "RAG",
      "AI agents",
    ],
    preferredSkills: [],
    atsKeywords: [],
    seniorityLevel: "",
    summary: "",
  };

  assert.deepEqual(normalizeJdAnalysisKeywords(analysis).requiredSkills, [
    "AI model deployment",
    "Fine-tuning and post-training techniques for domain adaptation",
    "Scalable architecture design",
    "Rapid prototyping",
    "RAG",
    "AI agents",
  ]);
});

test("keeps schedule and generic support phrases out of ATS alignment", () => {
  const analysis: JDAnalysis = {
    jobTitle: "Support Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "domestic",
    responsibilities: [],
    requiredSkills: [
      "Azure Cloud Assistance",
      "Microsoft Azure",
      "Azure Fundamentals",
      "Customer Support",
      "Escalation Management",
      "Communication Skills",
      "Cloud Technical Support",
      "Customer Operations",
      "technical support",
      "IT helpdesk",
      "Excellent verbal and written communication",
      "Ability to explain technical concepts to diverse clients",
      "Customer handling and expectation management",
      "Issue Resolution",
      "Client Satisfaction",
      "Documentation",
      "Troubleshooting",
      "Cloud environments",
      "Cloud platform",
      "Client-first solutions",
      "rotational shifts",
      "night shifts",
      "rotational week offs",
      "phone",
      "escalation",
      "verbal communication",
      "written communication",
    ],
    preferredSkills: ["weekend shifts", "Kubernetes"],
    atsKeywords: ["phone escalation", "shift flexibility", "Troubleshooting"],
    seniorityLevel: "",
    summary: "",
  };

  const normalized = normalizeJdAnalysisKeywords(analysis);
  assert.deepEqual(normalized.requiredSkills, [
    "Azure Cloud Assistance",
    "Microsoft Azure",
    "Azure Fundamentals",
  ]);
  assert.deepEqual(normalized.preferredSkills, ["Kubernetes"]);
  assert.deepEqual(normalized.atsKeywords, []);
  assert.deepEqual(atsAlignmentKeywords(analysis), [
    "Azure Cloud Assistance",
    "Microsoft Azure",
    "Azure Fundamentals",
  ]);
});

test("keeps interview-level communication and generic duties out of ATS alignment", () => {
  const genericPhrases = [
    "Excellent verbal and written communication",
    "Ability to explain technical concepts to diverse clients",
    "Customer handling and expectation management",
    "Customer Support",
    "Issue Resolution",
    "Escalation Management",
    "Client Satisfaction",
    "Verbal communication",
    "Written communication",
    "Documentation",
    "Troubleshooting",
    "Technical support",
    "IT helpdesk",
    "Cloud environments",
    "Cloud platform",
    "Client-first solutions",
    "Rotational shifts",
    "Shift flexibility",
  ];
  const analysis: JDAnalysis = {
    jobTitle: "Cloud Support Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "domestic",
    responsibilities: [],
    requiredSkills: [...genericPhrases, "Azure Fundamentals", "Microsoft Azure"],
    preferredSkills: [],
    atsKeywords: [...genericPhrases, "Kubernetes"],
    seniorityLevel: "",
    summary: "",
  };

  const normalized = normalizeJdAnalysisKeywords(analysis);
  assert.deepEqual(normalized.requiredSkills, ["Azure Fundamentals", "Microsoft Azure"]);
  assert.deepEqual(normalized.atsKeywords, ["Kubernetes"]);
  assert.deepEqual(normalized.autoIncludedSkills, []);
  assert.deepEqual(
    filterJdAlignmentKeywords(
      ["Azure Fundamentals", "Customer Support", "obsolete phrase", "Kubernetes"],
      normalized
    ),
    ["Azure Fundamentals", "Kubernetes"]
  );
  assert.equal(
    atsAlignmentCoveragePercent(normalized, ["Azure Fundamentals", ...genericPhrases, "obsolete phrase"]),
    33
  );
  assert.equal(
    atsAlignmentCoveragePercent(normalized, [...genericPhrases, "Azure Fundamentals", "Microsoft Azure", "Kubernetes"]),
    100
  );
});

test("routes evidence-backed keywords to review instead of the missing list", () => {
  assert.deepEqual(
    splitJdKeywordsByEvidence(
      ["Microsoft Azure", "Azure Cloud Assistance", "Customer Support", "Azure Fundamentals"],
      [],
      ["Microsoft Azure", "Azure Cloud Assistance"]
    ),
    {
      missing: ["Azure Fundamentals"],
      evidenceReview: ["Microsoft Azure", "Azure Cloud Assistance"],
    }
  );
});

test("deduplicates cached alias variants when an analysis is restored", () => {
  const analysis: JDAnalysis = {
    jobTitle: "Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "other-international",
    responsibilities: [],
    requiredSkills: ["GCP", "Google Cloud Platform (GCP)"],
    preferredSkills: ["Google Cloud Platform"],
    atsKeywords: ["GCP services", "AI/ML workload support", "AI/ML workloads"],
    seniorityLevel: "",
    summary: "",
  };

  const normalized = normalizeJdAnalysisKeywords(analysis);
  assert.deepEqual(normalized.requiredSkills, ["Google Cloud Platform (GCP)"]);
  assert.deepEqual(normalized.preferredSkills, []);
  assert.deepEqual(normalized.atsKeywords, ["AI/ML workloads"]);
});

test("normalizes optional requirement fields while keeping legacy analyses compatible", () => {
  const legacy = normalizeJdAnalysisKeywords({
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
  });
  assert.equal(legacy.yearsExperienceRequired, null);
  assert.deepEqual(legacy.educationRequirements, []);
  assert.deepEqual(legacy.certificationRequirements, []);

  const bounded = normalizeJdAnalysisKeywords({
    ...legacy,
    yearsExperienceRequired: 80,
    educationRequirements: ["  Bachelor's degree  ", ""],
    certificationRequirements: [" AWS certification "],
  });
  assert.equal(bounded.yearsExperienceRequired, 60);
  assert.deepEqual(bounded.educationRequirements, ["Bachelor's degree"]);
  assert.deepEqual(bounded.certificationRequirements, ["AWS certification"]);
});

test("preserves candidate match statuses only for current ATS-eligible keywords", () => {
  const normalized = normalizeJdAnalysisKeywords({
    jobTitle: "AI Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "other-international",
    responsibilities: [],
    requiredSkills: ["RAG", "Customer Support", "Fine-tuning"],
    preferredSkills: [],
    atsKeywords: [],
    candidateKeywordAssessments: [
      {
        keyword: "RAG",
        status: "have",
        reason: "Saved project documents retrieval-augmented generation.",
        evidence: [{
          sourceId: "project:rag",
          sourceType: "project",
          sourceLabel: "Project: Catalog Assistant",
          quote: "Built a retrieval-augmented generation pipeline.",
        }],
      },
      {
        keyword: "Fine-tuning",
        status: "partial",
        reason: "Saved project documents limited model fine-tuning exposure.",
        evidence: [{
          sourceId: "project:model",
          sourceType: "project",
          sourceLabel: "Project: Model Adaptation",
          quote: "Explored LoRA fine-tuning.",
        }],
      },
      {
        keyword: "Customer Support",
        status: "have",
        reason: "Irrelevant non-ATS requirement.",
        evidence: [{
          sourceId: "experience:support",
          sourceType: "achievement",
          sourceLabel: "Experience",
          quote: "Customer Support",
        }],
      },
    ],
    seniorityLevel: "",
    summary: "",
  });

  assert.deepEqual(normalized.candidateKeywordAssessments?.map(({ keyword, status }) => ({ keyword, status })), [
    { keyword: "RAG", status: "have" },
    { keyword: "Fine-tuning", status: "partial" },
  ]);
});

test("does not auto-include generic phrases or availability as resume skills", () => {
  const analysis: JDAnalysis = {
    jobTitle: "Support Engineer",
    company: "",
    location: "",
    isRemote: false,
    region: "domestic",
    responsibilities: [],
    requiredSkills: [
      "Verbal and written communication",
      "Cloud Technical Support",
      "Technical Support",
      "IT helpdesk",
      "Communication Skills",
      "Troubleshooting",
      "Rotational Shifts",
      "Night Shifts",
    ],
    preferredSkills: [],
    atsKeywords: ["Technical support", "Shift flexibility"],
    autoIncludedSkills: [
      "Verbal and written communication",
      "Cloud Technical Support",
      "Technical Support",
      "IT helpdesk",
      "Communication Skills",
      "Troubleshooting",
      "Rotational Shifts",
      "Night Shifts",
      "Shift flexibility",
      "Excel",
    ],
    seniorityLevel: "",
    summary: "",
  };

  const normalized = normalizeJdAnalysisKeywords(analysis);
  assert.deepEqual(normalized.autoIncludedSkills, []);
  assert.deepEqual(normalized.requiredSkills, []);
  assert.deepEqual(normalized.atsKeywords, []);
});
