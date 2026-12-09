import type { JDAnalysis } from "@/lib/types";

function aliasText(keyword: string): string {
  return keyword
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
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
]);

export function canonicalJdKeywordKey(keyword: string): string {
  const normalized = aliasText(keyword);
  return KEYWORD_ALIASES.get(normalized) ?? normalized;
}

function expandJdKeyword(keyword: string): string[] {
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
  return uniqueJdKeywords([...analysis.requiredSkills, ...analysis.atsKeywords]).filter(isAtsAlignmentKeyword);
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
  const autoIncludedSkills: string[] = [];
  const requiredSkills = uniqueJdKeywords(analysis.requiredSkills).filter(isAtsAlignmentKeyword).map(
    (keyword) => allLabels.get(canonicalJdKeywordKey(keyword)) ?? keyword
  );
  const requiredKeys = new Set(requiredSkills.map(canonicalJdKeywordKey));
  const preferredSkills = uniqueJdKeywords(analysis.preferredSkills).filter(isAtsAlignmentKeyword)
    .map((keyword) => allLabels.get(canonicalJdKeywordKey(keyword)) ?? keyword)
    .filter((keyword) => !requiredKeys.has(canonicalJdKeywordKey(keyword)));
  const knownKeys = new Set([...requiredSkills, ...preferredSkills].map(canonicalJdKeywordKey));
  const atsKeywords = uniqueJdKeywords(analysis.atsKeywords).filter(
    (keyword) => isAtsAlignmentKeyword(keyword) && !knownKeys.has(canonicalJdKeywordKey(keyword))
  );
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
    yearsExperienceRequired,
    educationRequirements,
    certificationRequirements,
  };
}
