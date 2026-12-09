import type { CandidateKeywordAssessment, JDAnalysis } from "@/lib/types";

export const MAX_JD_ALIGNMENT_KEYWORDS = 30;

function aliasText(keyword: string): string {
  return keyword
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

const MATCH_SYNONYM_GROUPS = [
  ["large language models", "large language model", "llms", "llm"],
  ["generative artificial intelligence", "generative ai", "gen ai", "genai"],
  ["retrieval augmented generation", "retrieval augmentation generation", "rag"],
  ["natural language processing", "nlp"],
  ["machine learning", "ml"],
  ["artificial intelligence", "ai"],
  ["application programming interface", "application programming interfaces", "apis", "api"],
  ["amazon web services", "aws"],
  ["google cloud platform", "gcp"],
  ["microsoft azure", "azure"],
  ["kubernetes", "k8s"],
  ["continuous integration continuous delivery", "continuous integration and continuous delivery", "ci cd"],
  ["fine tuning", "model adaptation", "model tuning"],
  ["vector database", "vector databases", "vector store", "vector stores"],
];

const MATCH_STOP_WORDS = new Set(["a", "an", "and", "for", "in", "of", "or", "the", "to", "with"]);

function normalizedMatchText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/c\+\+/g, " c plus plus ")
    .replace(/c#/g, " c sharp ")
    .replace(/\.net/g, " dot net ")
    .replace(/[‐‑‒–—―]/g, "-")
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function stemMatchToken(token: string): string {
  if (token.length > 6 && token.endsWith("ing")) return token.slice(0, -3);
  if (token.length > 5 && token.endsWith("ied")) return `${token.slice(0, -3)}y`;
  if (token.length > 5 && token.endsWith("ed")) return token.slice(0, -2);
  if (token.length > 5 && token.endsWith("es") && !token.endsWith("ses")) return token.slice(0, -2);
  if (token.length > 4 && token.endsWith("s") && !token.endsWith("ss")) return token.slice(0, -1);
  return token;
}

function matchFeatures(value: string): Set<string> {
  let expanded = ` ${normalizedMatchText(value)} `;
  const features = new Set<string>();
  const groups = MATCH_SYNONYM_GROUPS
    .map((phrases, index) => ({ phrases, index }))
    .sort((a, b) => Math.max(...b.phrases.map((phrase) => phrase.length)) -
      Math.max(...a.phrases.map((phrase) => phrase.length)));

  for (const { phrases, index } of groups) {
    let matched = false;
    for (const phrase of phrases) {
      const normalized = normalizedMatchText(phrase);
      const needle = ` ${normalized} `;
      if (expanded.includes(needle)) {
        expanded = expanded.split(needle).join(` syn${index} `);
        matched = true;
      }
    }
    if (matched) features.add(`syn${index}`);
  }

  for (const rawToken of expanded.trim().split(/\s+/)) {
    if (!rawToken || /^syn\d+$/.test(rawToken)) continue;
    const token = stemMatchToken(rawToken);
    if (!MATCH_STOP_WORDS.has(token)) features.add(token);
  }
  return features;
}

export function keywordMatchScore(keyword: string, factText: string): number {
  const keywordFeatures = matchFeatures(keyword);
  if (keywordFeatures.size === 0) return 0;
  const factFeatures = matchFeatures(factText);
  const shared = [...keywordFeatures].filter((feature) => factFeatures.has(feature)).length;
  return shared / keywordFeatures.size;
}

const KEYWORD_ALIASES = new Map([
  ["gcp", "google cloud platform"],
  ["google cloud platform gcp", "google cloud platform"],
  ["google cloud platform gcp services", "google cloud platform"],
  ["gcp services", "google cloud platform"],
  ["google cloud platform services", "google cloud platform"],
  ["google cloud services", "google cloud platform"],
  ["english c1", "english proficiency c1"],
  ["english c1 proficiency", "english proficiency c1"],
  ["ai ml workload", "ai ml workloads"],
  ["ai ml workload support", "ai ml workloads"],
  ["ai ml workloads support", "ai ml workloads"],
  ["fine tuning techniques", "ai model tuning"],
  ["fine tuning", "ai model tuning"],
  ["ai solution production", "ai model deployment"],
  ["post training techniques", "post training"],
  ["scalable architectures", "scalable architecture design"],
  ["rapid prototyping and coding demos", "rapid prototyping"],
]);

export function canonicalJdKeywordKey(keyword: string): string {
  const normalized = aliasText(keyword);
  if (/^scalable architecture design for .+$/.test(normalized)) return "scalable architecture design";
  return KEYWORD_ALIASES.get(normalized) ?? normalized;
}

function redundantKeywordKeys(keywords: string[]): Set<string> {
  const keys = new Set(keywords.map(canonicalJdKeywordKey));
  const redundant = new Set<string>();
  if (
    keys.has("ai models") &&
    [...keys].some((key) => /^ai model (?:adaptation|tuning|deployment)$/.test(key))
  ) {
    redundant.add("ai models");
  }
  if (keys.has("deployment") && keys.has("ai model deployment")) {
    redundant.add("deployment");
  }
  if (keys.has("production") && keys.has("ai model deployment")) {
    redundant.add("production");
  }
  if (keys.has("fine tuning and post training techniques for domain adaptation")) {
    redundant.add("ai model tuning");
    redundant.add("post training");
    redundant.add("domain adaptation");
  }
  return redundant;
}

function expandJdKeyword(keyword: string): string[] {
  const normalized = aliasText(keyword);
  if (normalized === "fine tuning" || normalized === "fine tuning techniques") {
    return ["AI model tuning"];
  }
  if (normalized === "ai solution production") {
    return ["AI model deployment"];
  }
  if (/^scalable architecture design for .+$/.test(normalized)) {
    return ["Scalable architecture design"];
  }
  if (normalized === "rapid prototyping and coding demos") {
    return ["Rapid prototyping"];
  }
  if (
    /^(?:(?:google cloud platform\s*)?\(?(?:gcp)\)?|google cloud platform)\s+services?\s+(?:and|&)\s+cloud infrastructure$/i.test(
      keyword.trim()
    )
  ) {
    return ["Google Cloud Platform (GCP)", "Cloud infrastructure"];
  }
  return [keyword.trim()];
}

function displayPriority(keyword: string): number {
  const normalized = aliasText(keyword);
  if (normalized === "ai model tuning") return 2;
  if (normalized === "fine tuning" || normalized === "fine tuning techniques") return 1;
  if (normalized === "google cloud platform gcp" || normalized === "google cloud platform gcp services") return 3;
  if (normalized === "google cloud platform" || normalized === "google cloud platform services") return 2;
  if (normalized === "gcp" || normalized === "gcp services" || normalized === "google cloud services") return 1;
  if (normalized === "english proficiency c1") return 2;
  if (normalized === "english c1") return 1;
  if (normalized === "ai ml workloads") return 2;
  if (
    normalized === "ai ml workload support" ||
    normalized === "ai ml workloads support" ||
    normalized === "ai ml workload"
  ) return 1;
  if (normalized === "rapid prototyping") return 2;
  if (normalized === "rapid prototyping and coding demos") return 1;
  return keyword.length;
}

export function uniqueJdKeywords(keywords: string[]): string[] {
  const unique = new Map<string, { label: string; priority: number }>();
  for (const raw of keywords) {
    if (typeof raw !== "string" || !raw.trim()) continue;
    for (const keyword of expandJdKeyword(raw)) {
      const key = canonicalJdKeywordKey(keyword);
      if (!key) continue;
      const priority = displayPriority(keyword);
      const existing = unique.get(key);
      if (!existing) unique.set(key, { label: keyword, priority });
      else if (priority > existing.priority) unique.set(key, { label: keyword, priority });
    }
  }
  return [...unique.values()].map(({ label }) => label);
}

const NON_ATS_KEYWORD_PATTERNS = [
  /^(?:(?:cloud|customer|client|technical|it|azure|aws|gcp|google cloud|user|application|product)\s+)*(?:support|service|help\s*desk|helpdesk)(?:\s+(?:skills?|operations|management))?$/,
  /^(?:(?:verbal|written|oral)\s+(?:and\s+)?)*(?:communication)(?:\s+(?:skills?|abilities?))?$/,
  /^(?:(?:phone|telephone|call|customer|client|technical|support)\s+)*(?:escalation|escalations)(?:\s+(?:management|handling|resolution))?$/,
  /^(?:phone|telephone|call|email|chat|live chat)(?:\s+(?:support|handling|communication|escalation))?$/,
  /^(?:(?:excellent|strong|effective|clear|good|professional)\s+)*(?:(?:verbal|written|oral)\s+(?:and\s+)?)*(?:communication)(?:\s+(?:skills?|abilities?))?(?:\s+(?:to|with|for)\s+.+)?$/,
  /^(?:(?:excellent|strong|effective|clear|good|professional)\s+)*(?:ability|able|capacity|skill|skills)\s+to\s+(?:explain|communicate|articulate|present)\b.*$/,
  /^(?:(?:ability|able|capacity|skill|skills)\s+to\s+)?(?:communicate|explain|articulate|present)\b.*$/,
  /^(?:customer|client)\s+handling(?:\s+and\s+expectation\s+management)?$/,
  /^(?:customer|client)\s+(?:satisfaction|success|care|operations)(?:\s+(?:management|skills?))?$/,
  /^(?:client|customer)\s+(?:first|centric|focused|oriented)\s+solutions?$/,
  /^(?:cloud|public cloud|private cloud|hybrid cloud)\s+(?:platforms?|environments?)$/,
  /^(?:technical\s+)?troubleshooting(?:\s+skills?)?$/,
  /^(?:technical\s+)?documentation(?:\s+(?:skills?|writing))?$/,
  /^(?:(?:rotational|rotating|night|day|evening|weekend|weeknight)\s+)?shifts?$/,
  /^(?:(?:rotational|rotating)\s+)?week\s+offs?$/,
  /^(?:shift\s+)?(?:flexibility|availability)$/,
  /^(?:work\s+)?availability$/,
  /^(?:work\s+)?schedules?$/,
];

const NON_ATS_KEYWORDS = new Set([
  "coding",
  "customer operations",
  "customer handling",
  "client satisfaction",
  "customer care",
  "interpersonal skills",
  "issue resolution",
  "troubleshooting",
  "documentation",
  "client first solutions",
  "cloud environments",
  "cloud environment",
  "cloud platform",
  "cloud platforms",
]);

export function isAtsAlignmentKeyword(keyword: string): boolean {
  const key = canonicalJdKeywordKey(keyword);
  return Boolean(key) &&
    !NON_ATS_KEYWORDS.has(key) &&
    !NON_ATS_KEYWORD_PATTERNS.some((pattern) => pattern.test(key));
}

export function atsAlignmentKeywords(
  analysis: Pick<JDAnalysis, "requiredSkills" | "atsKeywords">
): string[] {
  const keywords = uniqueJdKeywords([...analysis.requiredSkills, ...analysis.atsKeywords]);
  const redundantKeys = redundantKeywordKeys(keywords);
  return keywords.filter(
    (keyword) =>
      isAtsAlignmentKeyword(keyword) &&
      !redundantKeys.has(canonicalJdKeywordKey(keyword))
  ).slice(0, MAX_JD_ALIGNMENT_KEYWORDS);
}

export function filterJdAlignmentKeywords(
  keywords: string[],
  analysis: Pick<JDAnalysis, "requiredSkills" | "atsKeywords">
): string[] {
  const allowed = new Set(atsAlignmentKeywords(analysis).map(canonicalJdKeywordKey));
  return uniqueJdKeywords(keywords).filter((keyword) => allowed.has(canonicalJdKeywordKey(keyword)));
}

export function atsAlignmentCoveragePercent(
  analysis: Pick<JDAnalysis, "requiredSkills" | "atsKeywords">,
  includedKeywords: string[]
): number {
  const total = atsAlignmentKeywords(analysis);
  if (total.length === 0) return 100;
  return Math.round((filterJdAlignmentKeywords(includedKeywords, analysis).length / total.length) * 100);
}

export function splitJdKeywordsByEvidence(
  keywords: string[],
  autoIncluded: string[],
  evidenceKeywords: string[]
): { missing: string[]; evidenceReview: string[] } {
  const autoIncludedKeys = new Set(autoIncluded.map(canonicalJdKeywordKey));
  const evidenceKeys = new Set(evidenceKeywords.map(canonicalJdKeywordKey));
  const unresolved = uniqueJdKeywords(keywords).filter(
    (keyword) => isAtsAlignmentKeyword(keyword) && !autoIncludedKeys.has(canonicalJdKeywordKey(keyword))
  );
  return {
    missing: unresolved.filter((keyword) => !evidenceKeys.has(canonicalJdKeywordKey(keyword))),
    evidenceReview: unresolved.filter((keyword) => evidenceKeys.has(canonicalJdKeywordKey(keyword))),
  };
}

export function normalizeJdAnalysisKeywords(analysis: JDAnalysis): JDAnalysis {
  const allLabels = new Map(
    uniqueJdKeywords([...analysis.requiredSkills, ...analysis.preferredSkills, ...analysis.atsKeywords]).map(
      (keyword) => [canonicalJdKeywordKey(keyword), keyword]
    )
  );
  const redundantKeys = redundantKeywordKeys([...allLabels.values()]);
  const autoIncludedSkills: string[] = [];
  const requiredSkills = uniqueJdKeywords(analysis.requiredSkills)
    .filter((keyword) => isAtsAlignmentKeyword(keyword) && !redundantKeys.has(canonicalJdKeywordKey(keyword))).map(
    (keyword) => allLabels.get(canonicalJdKeywordKey(keyword)) ?? keyword
  ).slice(0, MAX_JD_ALIGNMENT_KEYWORDS);
  const requiredKeys = new Set(requiredSkills.map(canonicalJdKeywordKey));
  const preferredSkills = uniqueJdKeywords(analysis.preferredSkills).filter(isAtsAlignmentKeyword)
    .map((keyword) => allLabels.get(canonicalJdKeywordKey(keyword)) ?? keyword)
    .filter(
      (keyword) =>
        !requiredKeys.has(canonicalJdKeywordKey(keyword)) &&
        !redundantKeys.has(canonicalJdKeywordKey(keyword))
    );
  const knownKeys = new Set([...requiredSkills, ...preferredSkills].map(canonicalJdKeywordKey));
  const atsKeywords = uniqueJdKeywords(analysis.atsKeywords).filter(
    (keyword) =>
      isAtsAlignmentKeyword(keyword) &&
      !knownKeys.has(canonicalJdKeywordKey(keyword)) &&
      !redundantKeys.has(canonicalJdKeywordKey(keyword))
  ).slice(0, Math.max(0, MAX_JD_ALIGNMENT_KEYWORDS - requiredSkills.length));
  const allowedAssessmentKeys = new Set([...requiredSkills, ...atsKeywords].map(canonicalJdKeywordKey));
  const seenAssessmentKeys = new Set<string>();
  const candidateKeywordAssessments = Array.isArray(analysis.candidateKeywordAssessments)
    ? analysis.candidateKeywordAssessments.filter((item): item is CandidateKeywordAssessment => {
        if (
          !item ||
          typeof item.keyword !== "string" ||
          (item.status !== "have" &&
            item.status !== "partial" &&
            item.status !== "dont-have" &&
            item.status !== "unverified") ||
          typeof item.reason !== "string" ||
          !Array.isArray(item.evidence)
        ) return false;
        const key = canonicalJdKeywordKey(item.keyword);
        if (!allowedAssessmentKeys.has(key) || seenAssessmentKeys.has(key)) return false;
        const validEvidence = item.evidence.every(
          (evidence) =>
            evidence &&
            typeof evidence.sourceId === "string" &&
            typeof evidence.sourceLabel === "string" &&
            typeof evidence.quote === "string" &&
            [
              "experience",
              "achievement",
              "project",
              "skill",
              "education",
              "certification",
              "custom-section",
              "profile",
              "candidate-confirmation",
              "publication",
              "leadership",
              "language",
            ].includes(evidence.sourceType)
        );
        if (
          !validEvidence ||
          !item.reason.trim() ||
          item.reason.length > 240 ||
          item.evidence.length > 3 ||
          ((item.status === "dont-have" || item.status === "unverified") && item.evidence.length > 0) ||
          ((item.status === "have" || item.status === "partial") && item.evidence.length === 0) ||
          (item.status === "unverified" &&
            !["RATE_LIMITED", "TRUNCATED", "INVALID_CITATION", "TIMEOUT", "INCOMPLETE_OUTPUT", "PROVIDER_ERROR"]
              .includes(item.verificationIssue ?? "")) ||
          (item.status !== "unverified" && item.verificationIssue !== undefined)
        ) return false;
        seenAssessmentKeys.add(key);
        return true;
      })
    : undefined;
  const yearsExperienceRequired =
    typeof analysis.yearsExperienceRequired === "number" &&
    Number.isFinite(analysis.yearsExperienceRequired) &&
    analysis.yearsExperienceRequired > 0
      ? Math.min(60, analysis.yearsExperienceRequired)
      : null;
  const educationRequirements = Array.isArray(analysis.educationRequirements)
    ? analysis.educationRequirements
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
    : [];
  const certificationRequirements = Array.isArray(analysis.certificationRequirements)
    ? analysis.certificationRequirements
        .filter((item): item is string => typeof item === "string" && item.trim().length > 0)
        .map((item) => item.trim())
    : [];
  return {
    ...analysis,
    requiredSkills,
    preferredSkills,
    atsKeywords,
    autoIncludedSkills,
    ...(candidateKeywordAssessments ? { candidateKeywordAssessments } : {}),
    yearsExperienceRequired,
    educationRequirements,
    certificationRequirements,
  };
}
