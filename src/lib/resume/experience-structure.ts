import type { ResolvedResume } from "@/lib/types";

export const MAX_EXPERIENCE_BULLET_CHARS = 320;
const MAX_STRUCTURED_BULLETS_PER_SOURCE = 16;

const FUNCTION_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by", "did", "do", "does",
  "for", "from", "had", "has", "have", "he", "her", "hers", "him", "his", "i", "in", "into",
  "is", "it", "its", "me", "my", "of", "on", "or", "our", "ours", "she", "that", "the", "their",
  "theirs", "them", "they", "this", "those", "through", "to", "us", "was", "we", "were", "which",
  "while", "who", "with", "you", "your",
]);
const NUMBER_WORDS = new Set([
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "hundred", "thousand", "million", "billion",
]);
const LEADING_CONNECTORS = /^(?:(?:and|or|but|also|then)\b[\s,:-]*)+/i;

export interface ExperienceStructureSource {
  id: string;
  experienceIndex: number;
  bulletIndex: number;
  title: string;
  company: string;
  text: string;
}

export interface GroundedExperienceBullet {
  text: string;
  evidenceQuote: string;
}

export interface ExperienceStructureSuggestion {
  id: string;
  bullets: GroundedExperienceBullet[];
}

export interface ExperienceStructureResult {
  resume: ResolvedResume;
  requestedCount: number;
  restructuredCount: number;
  fallbackCount: number;
  unresolvedCount: number;
  rejectionCounts: Record<string, number>;
}

function stem(token: string): string {
  const value = token.toLowerCase();
  if (value === "owned") return "own";
  if (value.length > 6 && value.endsWith("ies")) return `${value.slice(0, -3)}y`;
  if (value.length > 5 && value.endsWith("ied")) return `${value.slice(0, -3)}y`;
  if (value.length > 6 && value.endsWith("ing")) {
    const base = value.slice(0, -3);
    return base.length > 2 && base.at(-1) === base.at(-2) ? base.slice(0, -1) : base;
  }
  if (value.length > 5 && value.endsWith("ed")) {
    const base = value.slice(0, -2);
    if (base.length > 2 && base.at(-1) === base.at(-2)) return base.slice(0, -1);
    if (base.endsWith("at")) return `${base}e`;
    return base;
  }
  if (value.length > 4 && value.endsWith("s") && !value.endsWith("ss")) return value.slice(0, -1);
  return value;
}

function words(value: string): string[] {
  return value.match(/[\p{L}\p{N}]+(?:[+#./-][\p{L}\p{N}]+)*/gu) ?? [];
}

function contentWords(value: string): string[] {
  return words(value)
    .map(stem)
    .filter((token) => !FUNCTION_WORDS.has(token));
}

function counts(values: string[]): Map<string, number> {
  const result = new Map<string, number>();
  for (const value of values) result.set(value, (result.get(value) ?? 0) + 1);
  return result;
}

function supportedByEvidence(text: string, evidenceQuote: string): boolean {
  const evidenceCounts = counts(contentWords(evidenceQuote));
  return contentWords(text).every((token) => {
    const count = evidenceCounts.get(token) ?? 0;
    if (count < 1) return false;
    evidenceCounts.set(token, count - 1);
    return true;
  });
}

function properNounAnchors(value: string): string[] {
  const anchors: string[] = [];
  const pattern = /\b[A-Z][A-Za-z0-9+#.-]*\b/g;
  for (const match of value.matchAll(pattern)) {
    const start = match.index ?? 0;
    const before = value.slice(0, start);
    if (/[.!?]\s*$/.test(before) || match[0] === match[0].toUpperCase()) continue;
    anchors.push(match[0].toLowerCase());
  }
  for (const token of words(value)) {
    if (/^(?:[A-Z]{2,}(?:\/[A-Z]{2,})*|\d+[A-Za-z]+)$/.test(token)) {
      anchors.push(token.toLowerCase());
    }
  }
  return anchors;
}

function factualAnchors(value: string): string[] {
  const numeric = value.match(/\b\d+(?:[,.]\d+)*(?:\+|%)?/g) ?? [];
  const spelledNumbers = words(value).filter((token) => NUMBER_WORDS.has(token.toLowerCase()));
  return [...numeric, ...spelledNumbers, ...properNounAnchors(value)].map((item) => item.toLowerCase());
}

function missingAnchors(sourceText: string, outputText: string): string[] {
  const available = new Set([
    ...factualAnchors(outputText),
    ...words(outputText).map(stem),
  ]);
  return [...new Set(factualAnchors(sourceText))].filter((anchor) => !available.has(anchor));
}

function hasAllAnchors(sourceText: string, outputText: string): boolean {
  return missingAnchors(sourceText, outputText).length === 0;
}

function suggestionRejectionReason(
  sourceText: string,
  suggestion: ExperienceStructureSuggestion | undefined
): string | null {
  if (!suggestion) return "missing_output";
  if (
    !Array.isArray(suggestion.bullets) ||
    suggestion.bullets.length < 2 ||
    suggestion.bullets.length > MAX_STRUCTURED_BULLETS_PER_SOURCE
  ) {
    return "invalid_bullet_count";
  }

  const outputs: string[] = [];
  let evidenceCursor = 0;
  for (const [bulletIndex, bullet] of suggestion.bullets.entries()) {
    if (
      typeof bullet?.text !== "string" ||
      typeof bullet.evidenceQuote !== "string" ||
      bullet.text.trim().length === 0 ||
      bullet.text.trim().length > MAX_EXPERIENCE_BULLET_CHARS ||
      bullet.evidenceQuote.trim().length === 0
    ) {
      return "invalid_bullet_shape";
    }
    const text = bullet.text.trim();
    const evidenceQuote = bullet.evidenceQuote.trim();
    const sourceIndex = sourceText.indexOf(evidenceQuote, evidenceCursor);
    if (sourceIndex < 0) return `evidence_not_found_at_${bulletIndex}`;
    if (evidenceQuote.length > 900) return `evidence_too_long_at_${bulletIndex}`;
    if (!supportedByEvidence(text, evidenceQuote)) return `unsupported_wording_at_${bulletIndex}`;
    evidenceCursor = sourceIndex + evidenceQuote.length;
    outputs.push(text);
  }

  const missingAnchorCount = missingAnchors(sourceText, outputs.join(" ")).length;
  return missingAnchorCount === 0 ? null : `missing_metric_or_technology_${missingAnchorCount}`;
}

function styleBullet(value: string): string {
  const trimmed = value.trim().replace(LEADING_CONNECTORS, "").replace(/[,\s;:]+$/, "");
  if (!trimmed) return "";
  const capitalized = trimmed[0].toLocaleUpperCase() + trimmed.slice(1);
  return /[.!?]$/.test(capitalized) ? capitalized : `${capitalized}.`;
}

function splitAtNaturalBoundaries(text: string): string[] {
  const boundaries = /(?<=[.!?;])\s+|,\s+(?=(?:(?:and|but|also|then|while)\s+)?(?:I|we|they|he|she|working|handling|using|building|creating|developing|deploying|integrating|delivering|performing|managing|leading|automating|writing|leveraging|applying|incorporating|producing|collecting|capturing|monitoring|migrating|maintaining|designing)\b)/gi;
  return text.split(boundaries).map((part) => part.trim()).filter(Boolean);
}

function splitLongClause(text: string): string[] {
  const chunks: string[] = [];
  let remaining = text.trim();
  while (remaining.length > MAX_EXPERIENCE_BULLET_CHARS) {
    const limit = MAX_EXPERIENCE_BULLET_CHARS;
    const start = Math.floor(limit * 0.55);
    const boundary = Math.max(
      remaining.lastIndexOf(", ", limit),
      remaining.lastIndexOf("; ", limit),
      remaining.lastIndexOf(" ", limit)
    );
    if (boundary < start) return [];
    chunks.push(remaining.slice(0, boundary + (remaining[boundary] === "," ? 1 : 0)).trim());
    remaining = remaining.slice(boundary + (remaining[boundary] === "," ? 1 : 0)).trim();
  }
  if (remaining) chunks.push(remaining);
  return chunks;
}

export function splitExperienceBulletDeterministically(sourceText: string): string[] {
  if (sourceText.trim().length <= MAX_EXPERIENCE_BULLET_CHARS) return [sourceText.trim()];

  const naturalParts = splitAtNaturalBoundaries(sourceText);
  const expanded = naturalParts.flatMap((part) =>
    part.length > MAX_EXPERIENCE_BULLET_CHARS ? splitLongClause(part) : [part]
  );
  const bullets = expanded.map(styleBullet).filter(Boolean);
  if (
    bullets.length < 2 ||
    bullets.some((bullet) => bullet.length > MAX_EXPERIENCE_BULLET_CHARS) ||
    !hasAllAnchors(sourceText, bullets.join(" "))
  ) {
    return [];
  }
  return bullets;
}

export function collectLongExperienceBullets(resume: ResolvedResume): ExperienceStructureSource[] {
  return resume.experience.flatMap((experience, experienceIndex) =>
    experience.bullets.flatMap((text, bulletIndex) =>
      text.trim().length > MAX_EXPERIENCE_BULLET_CHARS
        ? [{
            id: `experience-${experienceIndex}-bullet-${bulletIndex}`,
            experienceIndex,
            bulletIndex,
            title: experience.title,
            company: experience.company,
            text,
          }]
        : []
    )
  );
}

export function restructureExperienceBullets(
  resume: ResolvedResume,
  suggestions: ExperienceStructureSuggestion[]
): ExperienceStructureResult {
  const sources = collectLongExperienceBullets(resume);
  const suggestionById = new Map(suggestions.map((suggestion) => [suggestion.id, suggestion]));
  let restructuredCount = 0;
  let fallbackCount = 0;
  let unresolvedCount = 0;
  const rejectionCounts: Record<string, number> = {};

  const experience = resume.experience.map((entry, experienceIndex) => {
    const bullets: string[] = [];
    const sourceBulletIds: (string | null)[] = [];
    entry.bullets.forEach((sourceText, bulletIndex) => {
      const source = sources.find(
        (candidate) =>
          candidate.experienceIndex === experienceIndex && candidate.bulletIndex === bulletIndex
      );
      const suggestion = source ? suggestionById.get(source.id) : undefined;
      const rejectionReason = source ? suggestionRejectionReason(sourceText, suggestion) : null;
      const valid = rejectionReason === null && suggestion ? suggestion.bullets : null;
      const fallback = !valid && source ? splitExperienceBulletDeterministically(sourceText) : [];
      const replacement = valid?.map((bullet) => bullet.text.trim()) ?? fallback;

      if (valid) restructuredCount++;
      else if (fallback.length > 1) fallbackCount++;
      else if (source) unresolvedCount++;
      if (source && rejectionReason) {
        rejectionCounts[rejectionReason] = (rejectionCounts[rejectionReason] ?? 0) + 1;
      }

      for (const text of replacement.length > 0 ? replacement : [sourceText]) {
        bullets.push(text);
        if (entry.sourceBulletIds) {
          sourceBulletIds.push(entry.sourceBulletIds[bulletIndex] ?? null);
        }
      }
    });

    return {
      ...entry,
      bullets,
      ...(entry.sourceBulletIds ? { sourceBulletIds } : {}),
    };
  });

  return {
    resume: { ...resume, experience },
    requestedCount: sources.length,
    restructuredCount,
    fallbackCount,
    unresolvedCount,
    rejectionCounts,
  };
}
