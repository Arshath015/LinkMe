import type { ResolvedResume } from "@/lib/types";
import {
  areNearDuplicateExperienceBullets,
  isExperienceBulletCoveredByProject,
} from "@/lib/resume/experience-bullets";

export const MAX_EXPERIENCE_BULLET_CHARS = 320;
const MAX_STRUCTURED_BULLETS_PER_SOURCE = 8;

const FUNCTION_WORDS = new Set([
  "a", "an", "and", "are", "as", "at", "be", "been", "being", "but", "by", "did", "do", "does",
  "for", "from", "had", "has", "have", "he", "her", "hers", "him", "his", "i", "in", "into",
  "is", "it", "its", "me", "my", "of", "on", "or", "our", "ours", "she", "that", "the", "their",
  "theirs", "them", "they", "this", "those", "through", "to", "us", "was", "we", "were", "which",
  "while", "who", "with", "you", "your", "about", "across", "after", "around", "before", "between",
  "during", "into", "over", "per", "throughout", "under", "via", "within",
]);
const NUMBER_WORDS = new Set([
  "zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine", "ten",
  "hundred", "thousand", "million", "billion",
]);
const ACTION_VERBS = new Set([
  "achieved", "adapted", "analyzed", "applied", "automated", "authored", "benchmarked", "built",
  "collaborated", "configured", "connected", "consolidated", "converted", "created", "cut", "defined",
  "delivered", "deployed", "designed", "developed", "drove", "enabled", "engineered", "established",
  "evaluated", "executed", "expanded", "generated", "identified", "implemented", "improved", "increased",
  "initiated", "integrated", "introduced", "launched", "led", "maintained", "managed", "migrated",
  "monitored", "operated", "optimized", "orchestrated", "owned", "partnered", "produced", "programmed",
  "reduced", "refactored", "replaced", "resolved", "restructured", "routed", "scaled", "secured", "shipped",
  "streamlined", "trained", "transformed", "translated", "validated", "wrote",
]);
const WEAK_ACTION_VERBS = new Set(["assisted", "handled", "helped", "participated", "used", "utilized", "worked"]);
const THIRD_PERSON_ACTIONS = new Set([
  "automates", "builds", "creates", "delivers", "deploys", "designs", "develops", "integrates",
  "leads", "manages", "monitors", "optimizes", "reduces", "uses",
]);
const UNINFLECTED_ACTIONS = new Set([
  "automate", "build", "create", "deliver", "deploy", "design", "develop", "integrate", "lead",
  "manage", "monitor", "optimize", "reduce", "use", "write",
]);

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
  evidenceQuotes: string[];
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
  deduplicatedCount: number;
  rejectionCounts: Record<string, number>;
}

export function assertExperienceRestructuringComplete(
  result: Pick<ExperienceStructureResult, "unresolvedCount">
): void {
  if (result.unresolvedCount > 0) {
    throw new Error(
      "The resume could not be generated because one or more long experience entries could not be safely rewritten. Please retry or shorten those entries in the Knowledge Base."
    );
  }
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

function isPastActionVerb(word: string): boolean {
  return ACTION_VERBS.has(word) ||
    (word.length > 4 && word.endsWith("ed") && !WEAK_ACTION_VERBS.has(word));
}

function properNounAnchors(value: string): string[] {
  const anchors: string[] = [];
  const pattern = /\b[A-Z][A-Za-z0-9+#]*\b/g;
  for (const match of value.matchAll(pattern)) {
    const start = match.index ?? 0;
    const before = value.slice(0, start);
    if (start === 0 || /[.!?]\s*$/.test(before) || match[0] === match[0].toUpperCase()) continue;
    anchors.push(match[0].toLowerCase());
  }
  for (const token of words(value)) {
    for (const part of token.split(/[/-]/)) {
      if (/^(?:[A-Z]{2,}|\d+[A-Za-z]+)$/.test(part)) {
        anchors.push(part.toLowerCase());
      }
    }
  }
  return anchors;
}

function factualAnchors(value: string): string[] {
  const numeric = value.match(/\b\d+(?:[,.]\d+)*(?:\+|%)?/g) ?? [];
  const spelledNumbers = words(value).filter((token) => NUMBER_WORDS.has(token.toLowerCase()));
  return [...numeric, ...spelledNumbers, ...properNounAnchors(value)].map((item) => item.toLowerCase());
}

function normalizeAnchor(anchor: string): string {
  const spelledNumber = anchor.toLowerCase();
  const numberValues: Record<string, string> = {
    zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5",
    six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  };
  return numberValues[spelledNumber] ?? spelledNumber.replace(/,/g, "");
}

function missingSourceMetrics(sourceText: string, outputText: string): string[] {
  const available = new Set(factualAnchors(outputText).map(normalizeAnchor));
  const metrics = sourceText.match(/\b\d+(?:[,.]\d+)*(?:\+|%)?/g) ?? [];
  const spelledNumbers = words(sourceText).filter((token) => NUMBER_WORDS.has(token.toLowerCase()));
  return [...new Set([...metrics, ...spelledNumbers].map(normalizeAnchor))]
    .filter((metric) => !available.has(metric));
}

function unsupportedAnchors(text: string, evidenceQuotes: string[]): string[] {
  const evidence = new Set(evidenceQuotes.flatMap(factualAnchors).map(normalizeAnchor));
  return [...new Set(factualAnchors(text).map(normalizeAnchor))]
    .filter((anchor) => !evidence.has(anchor));
}

function isCompleteActionBullet(text: string): boolean {
  const trimmed = text.trim();
  const firstWord = words(trimmed)[0]?.toLowerCase();
  if (!firstWord || !isPastActionVerb(firstWord) || WEAK_ACTION_VERBS.has(firstWord)) return false;
  if (!/[.!?]$/.test(trimmed) || /[.!?]\s+\S/.test(trimmed)) return false;
  if (/\b(?:I|me|my|mine|we|us|our|ours)\b/i.test(trimmed)) return false;
  if ([...THIRD_PERSON_ACTIONS].some((verb) => new RegExp(`\\b(?:and|then)\\s+${verb}\\b`, "i").test(trimmed))) {
    return false;
  }
  if ([...UNINFLECTED_ACTIONS].some((verb) => new RegExp(`\\b(?:and|then)\\s+${verb}\\b`, "i").test(trimmed))) {
    return false;
  }
  return contentWords(trimmed).length >= 5;
}

function hasGroundedWording(text: string, evidenceQuotes: string[]): boolean {
  const evidenceWords = new Set(evidenceQuotes.flatMap(contentWords));
  const claims = contentWords(text).filter((word, index) => index > 0 || !isPastActionVerb(word));
  if (claims.length < 5) return false;
  const shared = claims.filter((word) => evidenceWords.has(word) || [...evidenceWords].some((candidate) => stem(candidate) === word));
  return shared.length / claims.length >= 0.5;
}

function hasDuplicateBullets(texts: string[]): boolean {
  return texts.some((text, index) =>
    texts.slice(0, index).some((previous) => areNearDuplicateExperienceBullets(previous, text))
  );
}

function suggestionRejectionReason(
  sourceText: string,
  suggestion: ExperienceStructureSuggestion | undefined
): string | null {
  if (!suggestion) return "missing_output";
  if (
    !Array.isArray(suggestion.bullets) ||
    suggestion.bullets.length < 1 ||
    suggestion.bullets.length > MAX_STRUCTURED_BULLETS_PER_SOURCE
  ) {
    return "invalid_bullet_count";
  }

  const outputs: string[] = [];
  for (const [bulletIndex, bullet] of suggestion.bullets.entries()) {
    if (
      typeof bullet?.text !== "string" ||
      bullet.text.trim().length === 0 ||
      bullet.text.trim().length > MAX_EXPERIENCE_BULLET_CHARS ||
      !Array.isArray(bullet.evidenceQuotes) ||
      bullet.evidenceQuotes.length < 1 ||
      bullet.evidenceQuotes.length > 3 ||
      bullet.evidenceQuotes.some(
        (quote) =>
          typeof quote !== "string" ||
          quote.trim().length === 0 ||
          quote.trim().length > 900 ||
          !sourceText.includes(quote.trim())
      )
    ) {
      return "invalid_bullet_shape";
    }
    const text = bullet.text.trim();
    const evidenceQuotes = bullet.evidenceQuotes.map((quote) => quote.trim());
    if (!isCompleteActionBullet(text)) return `incomplete_or_unprofessional_bullet_at_${bulletIndex}`;
    if (unsupportedAnchors(text, evidenceQuotes).length > 0) return `unsupported_anchor_at_${bulletIndex}`;
    if (!hasGroundedWording(text, evidenceQuotes)) return `weak_evidence_overlap_at_${bulletIndex}`;
    outputs.push(text);
  }

  if (hasDuplicateBullets(outputs)) return "duplicate_accomplishment";
  if (missingSourceMetrics(sourceText, outputs.join(" ")).length > 0) return "missing_source_metric";
  return null;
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
  let deduplicatedCount = 0;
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
      const replacement = valid?.map((bullet) => bullet.text.trim()) ?? [sourceText];

      if (valid) restructuredCount++;
      else if (source) fallbackCount++;
      if (source && rejectionReason) {
        rejectionCounts[rejectionReason] = (rejectionCounts[rejectionReason] ?? 0) + 1;
      }

      for (const text of replacement.length > 0 ? replacement : [sourceText]) {
        const duplicateOfProject = resume.projects.some((project) =>
          isExperienceBulletCoveredByProject(
            text,
            [project.name, project.subtitle ?? "", project.text].filter(Boolean).join(" ")
          )
        );
        const duplicateInRole = bullets.some((existing) =>
          areNearDuplicateExperienceBullets(existing, text)
        );
        if (duplicateOfProject || duplicateInRole) {
          deduplicatedCount++;
          continue;
        }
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
  const unresolvedCount = experience.reduce(
    (count, entry) =>
      count + entry.bullets.filter((bullet) => bullet.trim().length > MAX_EXPERIENCE_BULLET_CHARS).length,
    0
  );

  return {
    resume: { ...resume, experience },
    requestedCount: sources.length,
    restructuredCount,
    fallbackCount,
    unresolvedCount,
    deduplicatedCount,
    rejectionCounts,
  };
}
