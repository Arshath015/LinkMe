import { atsAlignmentKeywords, canonicalJdKeywordKey } from "@/lib/jd/keywords";
import { visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import type { KnowledgeBase } from "@/lib/knowledge-base/types";
import type {
  CandidateKeywordAssessment,
  CandidateKeywordEvidence,
  CandidateKeywordStatus,
  JDAnalysis,
  KnowledgeBaseEvidenceType,
} from "@/lib/types";

export interface CandidateKnowledgeFact {
  sourceId: string;
  sourceType: KnowledgeBaseEvidenceType;
  sourceLabel: string;
  text: string;
}

export const MAX_CANDIDATE_FACT_BATCH_CHARS = 48_000;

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
  return value === "have" || value === "partial" || value === "dont-have";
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
  if (candidate.status === "dont-have" && evidence.length > 0) return null;
  if (candidate.status !== "dont-have" && evidence.length === 0) return null;

  return { keyword, status: candidate.status, reason, evidence };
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
