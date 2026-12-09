import assert from "node:assert/strict";
import { test } from "node:test";
import {
  atsAlignmentCoveragePercent,
  atsAlignmentKeywords,
  filterJdAlignmentKeywords,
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
