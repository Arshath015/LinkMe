import {
  atsAlignmentKeywords,
  canonicalJdKeywordKey,
  keywordMatchScore,
} from "@/lib/jd/keywords";
import { visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import type { KnowledgeBase } from "@/lib/knowledge-base/types";
import type {
  CandidateKeywordAssessment,
  CandidateKeywordEvidence,
  CandidateKeywordStatus,
  CandidateKeywordVerificationIssue,
  JDAnalysis,
  KnowledgeBaseEvidenceType,
} from "@/lib/types";

export interface CandidateKnowledgeFact {
  sourceId: string;
  sourceType: KnowledgeBaseEvidenceType;
  sourceLabel: string;
  text: string;
}

export const MAX_CANDIDATE_FACT_BATCH_CHARS = 6_000;
export const MAX_CANDIDATE_FACTS_PER_KEYWORD = 5;
export const MAX_CANDIDATE_EXCERPT_CHARS = 320;
export const MAX_CANDIDATE_BUNDLE_BYTES = 12_000;
const MIN_CANDIDATE_MATCH_SCORE = 0.5;

export interface KeywordFactCandidate {
  fact: CandidateKnowledgeFact;
  excerpt: string;
  score: number;
}

export interface KeywordFactCandidateSet {
  keyword: string;
  candidates: KeywordFactCandidate[];
}

export interface CandidateKeywordBundle {
  keywordSets: KeywordFactCandidateSet[];
  user: string;
}

export interface CandidateAssessmentResolution {
  resolved: CandidateKeywordAssessment[];
  unresolved: Map<string, CandidateKeywordVerificationIssue>;
}

function cleanText(parts: (string | null | undefined)[]): string {
  return parts.map((part) => part?.trim() ?? "").filter(Boolean).join(" ").replace(/\s+/g, " ");
}

export function candidateKnowledgeFacts(kb: KnowledgeBase): CandidateKnowledgeFact[] {
  const visible = visibleKnowledgeBase(kb);
  const facts: CandidateKnowledgeFact[] = [];
  const add = (
    sourceId: string,
    sourceType: KnowledgeBaseEvidenceType,
    sourceLabel: string,
    text: string
  ) => {
    const normalized = text.trim().replace(/\s+/g, " ");
    if (normalized) facts.push({ sourceId, sourceType, sourceLabel, text: normalized });
  };

  visible.experience.forEach((entry) => {
    const role = Object.values(entry.titleVariants).find(Boolean) ?? "Experience";
    add(
      `experience:${entry.id}:details`,
      "experience",
      `Experience: ${role}`,
      cleanText([role, entry.contextLine])
    );
    entry.bullets.forEach((bullet) => {
      add(
        `achievement:${entry.id}:${bullet.id}`,
        "achievement",
        `Experience: ${role}`,
        cleanText([bullet.text, ...bullet.variants])
      );
    });
  });

  visible.projects.forEach((project) => {
    add(
      `project:${project.id}`,
      "project",
      `Project: ${project.name}`,
      cleanText([project.name, project.subtitle, project.stack.join(", "), project.text, ...project.variants])
    );
  });

  visible.skills.forEach((category, index) => {
    add(`skill:${index}`, "skill", `Skills: ${category.category}`, cleanText([category.category, ...category.items]));
  });

  visible.education.forEach((entry, index) => {
    add(
      `education:${index}`,
      "education",
      "Education",
      cleanText([entry.degree, entry.field, entry.detail])
    );
  });

  visible.certifications.forEach((entry, index) => {
    add(
      `certification:${index}`,
      "certification",
      "Certification",
      cleanText([entry.name, entry.issuer, entry.detail])
    );
  });

  visible.publicationsAndLeadership.publications.forEach((entry, index) => {
    add(
      `publication:${index}`,
      "publication",
      "Publication",
      cleanText([entry.title, entry.venue, entry.status, entry.detail])
    );
  });

  visible.publicationsAndLeadership.leadership.forEach((entry, index) => {
    add(
      `leadership:${index}`,
      "leadership",
      "Leadership",
      cleanText([entry.role, entry.org, entry.detail])
    );
  });

  visible.publicationsAndLeadership.languagesAndLicense.languages.forEach((entry, index) => {
    add(`language:${index}`, "language", "Language", cleanText([entry.name, entry.level]));
  });

  for (const section of visible.customSections ?? []) {
    if (section.includeInResume === false) continue;
    for (const entry of section.entries) {
      add(
        `custom-section:${section.id}:${entry.id}`,
        "custom-section",
        section.title,
        cleanText(Object.values(entry.values))
      );
    }
  }

  return facts;
}

function excerptForKeyword(text: string, keyword: string): string {
  if (text.length <= MAX_CANDIDATE_EXCERPT_CHARS) return text;
  let bestExcerpt = text.slice(0, MAX_CANDIDATE_EXCERPT_CHARS);
  let bestScore = keywordMatchScore(keyword, bestExcerpt);
  for (const match of text.matchAll(/[\p{L}\p{N}]+/gu)) {
    const index = match.index ?? 0;
    const start = Math.max(0, Math.min(index - 80, text.length - MAX_CANDIDATE_EXCERPT_CHARS));
    const excerpt = text.slice(start, start + MAX_CANDIDATE_EXCERPT_CHARS);
    const score = keywordMatchScore(keyword, excerpt);
    if (score > bestScore) {
      bestExcerpt = excerpt;
      bestScore = score;
    }
    if (bestScore === 1) break;
  }
  return bestExcerpt;
}

export function retrieveKeywordFactCandidates(
  keywords: string[],
  facts: CandidateKnowledgeFact[],
  topK = MAX_CANDIDATE_FACTS_PER_KEYWORD
): KeywordFactCandidateSet[] {
  return keywords.map((keyword) => ({
    keyword,
    candidates: facts
      .map((fact) => ({
        fact,
        score: keywordMatchScore(keyword, fact.text),
      }))
      .filter(({ score }) => score >= MIN_CANDIDATE_MATCH_SCORE)
      .sort((a, b) => b.score - a.score || a.fact.sourceId.localeCompare(b.fact.sourceId))
      .slice(0, topK)
      .map(({ fact, score }) => ({
        fact,
        score,
        excerpt: excerptForKeyword(fact.text, keyword),
      })),
  }));
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).byteLength;
}

function candidateBundlePayload(keywordSets: KeywordFactCandidateSet[]) {
  const factsById = new Map<string, {
    factId: string;
    sourceType: KnowledgeBaseEvidenceType;
    sourceLabel: string;
    excerpts: Set<string>;
  }>();
  for (const { candidates } of keywordSets) {
    for (const { fact, excerpt } of candidates) {
      const current = factsById.get(fact.sourceId) ?? {
        factId: fact.sourceId,
        sourceType: fact.sourceType,
        sourceLabel: fact.sourceLabel,
        excerpts: new Set<string>(),
      };
      current.excerpts.add(excerpt);
      factsById.set(fact.sourceId, current);
    }
  }
  return {
    keywords: keywordSets.map(({ keyword, candidates }) => ({
      keyword,
      candidateFactIds: [...new Set(candidates.map(({ fact }) => fact.sourceId))],
    })),
    candidateFacts: [...factsById.values()].map(({ excerpts, ...fact }) => ({
      ...fact,
      excerpts: [...excerpts],
    })),
  };
}

export function buildCandidateKeywordBundles(
  keywordSets: KeywordFactCandidateSet[],
  systemPrompt: string,
  maxInputBytes = MAX_CANDIDATE_BUNDLE_BYTES
): CandidateKeywordBundle[] {
  const systemBytes = utf8ByteLength(systemPrompt);
  const bundles: CandidateKeywordBundle[] = [];
  let current: KeywordFactCandidateSet[] = [];

  const flush = () => {
    if (current.length === 0) return;
    bundles.push({ keywordSets: current, user: JSON.stringify(candidateBundlePayload(current)) });
    current = [];
  };

  for (const keywordSet of keywordSets) {
    const proposed = [...current, keywordSet];
    const user = JSON.stringify(candidateBundlePayload(proposed));
    if (systemBytes + utf8ByteLength(user) > maxInputBytes && current.length > 0) {
      flush();
    }
    const singleUser = JSON.stringify(candidateBundlePayload([keywordSet]));
    if (systemBytes + utf8ByteLength(singleUser) > maxInputBytes) {
      throw new Error("A Knowledge Base evidence bundle exceeds the safe input budget.");
    }
    current.push(keywordSet);
  }
  flush();
  return bundles;
}

export function resolveFactIdAssessments(
  value: unknown,
  keywordSets: KeywordFactCandidateSet[]
): CandidateAssessmentResolution {
  const response = value !== null && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
  const rows = Array.isArray(response.assessments) ? response.assessments : [];
  const expected = new Map(
    keywordSets.map((set) => [canonicalJdKeywordKey(set.keyword), set])
  );
  const parsed = new Map<string, CandidateKeywordAssessment>();
  const invalid = new Set<string>();

  for (const row of rows) {
    if (row === null || typeof row !== "object" || Array.isArray(row)) continue;
    const item = row as Record<string, unknown>;
    if (typeof item.keyword !== "string") continue;
    const key = canonicalJdKeywordKey(item.keyword);
    const set = expected.get(key);
    if (!set) continue;
    if (parsed.has(key) || invalid.has(key)) {
      parsed.delete(key);
      invalid.add(key);
      continue;
    }
    if (
      (item.status !== "have" && item.status !== "partial" && item.status !== "dont-have") ||
      typeof item.reason !== "string" ||
      !item.reason.trim() ||
      item.reason.length > 240 ||
      !Array.isArray(item.factIds) ||
      item.factIds.length > 3 ||
      !item.factIds.every((factId) => typeof factId === "string")
    ) {
      invalid.add(key);
      continue;
    }

    const candidateById = new Map(set.candidates.map((candidate) => [candidate.fact.sourceId, candidate]));
    const factIds = [...new Set(item.factIds as string[])];
    if (
      (item.status === "dont-have" && factIds.length > 0) ||
      (item.status !== "dont-have" && factIds.length === 0) ||
      factIds.some((factId) => !candidateById.has(factId))
    ) {
      invalid.add(key);
      continue;
    }
    const evidence = factIds.flatMap((factId) => {
      const candidate = candidateById.get(factId);
      if (!candidate) return [];
      return [{
        sourceId: candidate.fact.sourceId,
        sourceType: candidate.fact.sourceType,
        sourceLabel: candidate.fact.sourceLabel,
        quote: candidate.excerpt,
      }];
    });
    parsed.set(key, {
      keyword: set.keyword,
      status: item.status,
      reason: item.reason.trim(),
      evidence,
    });
  }

  const resolved: CandidateKeywordAssessment[] = [];
  const unresolved = new Map<string, CandidateKeywordVerificationIssue>();
  for (const set of keywordSets) {
    const key = canonicalJdKeywordKey(set.keyword);
    const assessment = parsed.get(key);
    if (invalid.has(key)) {
      unresolved.set(set.keyword, "INVALID_CITATION");
    } else if (assessment) {
      resolved.push(assessment);
    } else {
      unresolved.set(set.keyword, "INCOMPLETE_OUTPUT");
    }
  }
  return { resolved, unresolved };
}

function splitFactForPrompt(
  fact: CandidateKnowledgeFact,
  maxCharacters: number
): CandidateKnowledgeFact[] {
  if (!fact.text.length) {
    if (JSON.stringify(fact).length <= maxCharacters) return [fact];
    throw new Error("A Knowledge Base source label is too large to analyze. Shorten its title and try again.");
  }
  const chunks: CandidateKnowledgeFact[] = [];
  let offset = 0;
  while (offset < fact.text.length) {
    let low = 1;
    let high = fact.text.length - offset;
    let bestLength = 0;
    while (low <= high) {
      const length = Math.floor((low + high) / 2);
      const candidate = { ...fact, text: fact.text.slice(offset, offset + length) };
      if (JSON.stringify(candidate).length <= maxCharacters) {
        bestLength = length;
        low = length + 1;
      } else {
        high = length - 1;
      }
    }
    if (bestLength === 0) {
      throw new Error("A Knowledge Base source label is too large to analyze. Shorten its title and try again.");
    }
    let chunkLength = bestLength;
    while (chunkLength > 0) {
      const end = offset + chunkLength;
      const endsWithHighSurrogate =
        end < fact.text.length &&
        fact.text.charCodeAt(end - 1) >= 0xd800 &&
        fact.text.charCodeAt(end - 1) <= 0xdbff &&
        fact.text.charCodeAt(end) >= 0xdc00 &&
        fact.text.charCodeAt(end) <= 0xdfff;
      if (endsWithHighSurrogate) {
        chunkLength -= 1;
        continue;
      }
      const text = fact.text.slice(offset, end);
      if (JSON.stringify({ ...fact, text }).length <= maxCharacters) {
        chunks.push({ ...fact, text });
        offset = end;
        break;
      }
      chunkLength -= 1;
    }
    if (chunkLength === 0) {
      throw new Error("A Knowledge Base source label is too large to analyze. Shorten its title and try again.");
    }
  }
  return chunks;
}

export function candidateKnowledgeFactBatches(
  facts: CandidateKnowledgeFact[],
  maxCharacters = MAX_CANDIDATE_FACT_BATCH_CHARS
): CandidateKnowledgeFact[][] {
  if (maxCharacters < 2) {
    throw new Error("The Knowledge Base analysis batch limit is too small.");
  }
  const batches: CandidateKnowledgeFact[][] = [];
  let current: CandidateKnowledgeFact[] = [];
  let currentCharacters = 2;

  for (const fact of facts) {
    for (const part of splitFactForPrompt(fact, maxCharacters - 2)) {
      const factCharacters = JSON.stringify(part).length;
      const commaCharacters = current.length > 0 ? 1 : 0;
      if (current.length > 0 && currentCharacters + commaCharacters + factCharacters > maxCharacters) {
        batches.push(current);
        current = [];
        currentCharacters = 2;
      }
      currentCharacters += (current.length > 0 ? 1 : 0) + factCharacters;
      current.push(part);
    }
  }
  if (current.length > 0) batches.push(current);
  return batches;
}

function normalizeEvidenceText(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[‐‑‒–—―]/g, "-")
    .replace(/\s+/g, " ")
    .trim();
}

function isCandidateStatus(value: unknown): value is CandidateKeywordStatus {
  return value === "have" || value === "partial" || value === "dont-have" || value === "unverified";
}

function isVerificationIssue(value: unknown): value is CandidateKeywordVerificationIssue {
  return value === "RATE_LIMITED" ||
    value === "TRUNCATED" ||
    value === "INVALID_CITATION" ||
    value === "TIMEOUT" ||
    value === "INCOMPLETE_OUTPUT" ||
    value === "PROVIDER_ERROR";
}

function normalizeOneAssessment(
  value: unknown,
  keyword: string,
  facts: Map<string, CandidateKnowledgeFact>
): CandidateKeywordAssessment | null {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return null;
  const candidate = value as Record<string, unknown>;
  if (!isCandidateStatus(candidate.status) || typeof candidate.reason !== "string") return null;
  const reason = candidate.reason.trim();
  if (!reason || reason.length > 240 || !Array.isArray(candidate.evidence)) return null;

  const evidence: CandidateKeywordEvidence[] = [];
  for (const item of candidate.evidence) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) return null;
    const reference = item as Record<string, unknown>;
    if (typeof reference.sourceId !== "string" || typeof reference.quote !== "string") return null;
    const fact = facts.get(reference.sourceId);
    const quote = reference.quote.trim();
    if (!fact || !quote || quote.length > 320) return null;
    if (!normalizeEvidenceText(fact.text).includes(normalizeEvidenceText(quote))) return null;
    evidence.push({
      sourceId: fact.sourceId,
      sourceType: fact.sourceType,
      sourceLabel: fact.sourceLabel,
      quote,
    });
  }

  if (evidence.length > 3) return null;
  if ((candidate.status === "dont-have" || candidate.status === "unverified") && evidence.length > 0) return null;
  if ((candidate.status === "have" || candidate.status === "partial") && evidence.length === 0) return null;
  const verificationIssue = candidate.verificationIssue;
  const normalizedVerificationIssue = isVerificationIssue(verificationIssue)
    ? verificationIssue
    : undefined;
  if (
    candidate.status === "unverified" &&
    !normalizedVerificationIssue
  ) return null;
  if (candidate.status !== "unverified" && verificationIssue !== undefined) return null;

  return {
    keyword,
    status: candidate.status,
    reason,
    evidence,
    ...(normalizedVerificationIssue ? { verificationIssue: normalizedVerificationIssue } : {}),
  };
}

export function validateCandidateKeywordAssessments(
  value: unknown,
  keywords: string[],
  candidateFacts: CandidateKnowledgeFact[],
  requireComplete = true
): CandidateKeywordAssessment[] | null {
  if (!Array.isArray(value)) return null;
  const expected = new Map(keywords.map((keyword) => [canonicalJdKeywordKey(keyword), keyword]));
  const facts = new Map(candidateFacts.map((fact) => [fact.sourceId, fact]));
  const parsed = new Map<string, CandidateKeywordAssessment>();
  const invalid = new Set<string>();

  for (const item of value) {
    if (item === null || typeof item !== "object" || Array.isArray(item)) continue;
    const candidate = item as Record<string, unknown>;
    if (typeof candidate.keyword !== "string") continue;
    const key = canonicalJdKeywordKey(candidate.keyword);
    const keyword = expected.get(key);
    if (!keyword) continue;
    if (parsed.has(key) || invalid.has(key)) {
      parsed.delete(key);
      invalid.add(key);
      continue;
    }
    const assessment = normalizeOneAssessment(item, keyword, facts);
    if (!assessment) {
      invalid.add(key);
      continue;
    }
    parsed.set(key, assessment);
  }

  const normalized = keywords.flatMap((keyword) => {
    const assessment = parsed.get(canonicalJdKeywordKey(keyword));
    return assessment ? [assessment] : [];
  });
  if (requireComplete && normalized.length !== keywords.length) return null;
  return normalized;
}

export function verifiedCandidateKeywordAssessments(
  kb: KnowledgeBase,
  jd: JDAnalysis
): CandidateKeywordAssessment[] | null {
  if (!Array.isArray(jd.candidateKeywordAssessments)) return null;
  return validateCandidateKeywordAssessments(
    jd.candidateKeywordAssessments,
    atsAlignmentKeywords(jd),
    candidateKnowledgeFacts(kb),
    false
  );
}
