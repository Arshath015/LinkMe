import type { ExperienceRewriteStatus, ResolvedResume } from "@/lib/types";
import {
  areNearDuplicateExperienceBullets,
  isProjectDuplicatedByExperience,
} from "@/lib/resume/experience-bullets";

export const MAX_EXPERIENCE_BULLET_CHARS = 320;
const MAX_STRUCTURED_BULLETS_PER_SOURCE = 8;
export const MAX_EXPERIENCE_MICROBATCH_BULLETS = 3;
export const MAX_EXPERIENCE_MICROBATCH_SOURCE_CHARS = 6000;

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
  factId: string;
  experienceIndex: number;
  bulletIndex: number;
  title: string;
  company: string;
  text: string;
}

export interface GroundedExperienceBullet {
  factId: string;
  text: string;
  evidenceQuotes: string[];
}

export interface ExperienceStructureSuggestion {
  id: string;
  factId: string;
  bullets: GroundedExperienceBullet[];
}

export interface ExperienceStructureResult {
  resume: ResolvedResume;
  requestedCount: number;
  restructuredCount: number;
  fallbackCount: number;
  preservedOriginalCount: number;
  unresolvedCount: number;
  deduplicatedCount: number;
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

function preservedOriginalSentences(text: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  const closingPunctuation = new Set(['"', "'", ")", "]", "}", "”", "’"]);
  const abbreviations = new Set(["dr", "e.g", "etc", "i.e", "jr", "mr", "mrs", "ms", "prof", "sr", "st", "vs"]);

  for (let index = 0; index < text.length; index++) {
    if (!".!?".includes(text[index])) continue;

    let end = index + 1;
    while (end < text.length && closingPunctuation.has(text[end])) end++;
    let next = end;
    while (next < text.length && /\s/.test(text[next])) next++;
    if (next === end || next >= text.length) continue;

    const previousWord = text.slice(start, index).match(/(?:^|\s)([A-Za-z]+(?:\.[A-Za-z]+)?)$/)?.[1]?.toLowerCase();
    if (text[index] === "." && previousWord && abbreviations.has(previousWord)) continue;
    if (text[index] === "." && /\d/.test(text[index - 1] ?? "") && /\d/.test(text[next] ?? "")) continue;
    if (!/[\p{Lu}\p{N}"'“‘([{]/u.test(text[next])) continue;

    const sentence = text.slice(start, end).trim();
    if (sentence) sentences.push(sentence);
    start = next;
    index = next - 1;
  }

  const finalSentence = text.slice(start).trim();
  if (finalSentence) sentences.push(finalSentence);
  return sentences.length > 0 ? sentences : [text.trim()];
}

function splitPreservedOriginalBullet(text: string): string[] {
  if (text.length <= 420) return [text];

  const groups: string[] = [];
  let current: string[] = [];
  for (const sentence of preservedOriginalSentences(text)) {
    const candidate = [...current, sentence].join(" ");
    if (current.length > 0 && (current.length >= 2 || candidate.length > 420)) {
      groups.push(current.join(" "));
      current = [sentence];
    } else {
      current.push(sentence);
    }
  }
  if (current.length > 0) groups.push(current.join(" "));
  return groups;
}

export type ExperienceRewriteRejectionCode =
  | "missing-output"
  | "invalid-bullet-count"
  | "invalid-bullet-shape"
  | "invalid-fact-id"
  | "incomplete-or-unprofessional-bullet"
  | "unsupported-anchor"
  | "weak-evidence-overlap"
  | "duplicate-accomplishment"
  | "missing-source-metric";

export function validateExperienceStructureSuggestion(
  source: ExperienceStructureSource,
  suggestion: ExperienceStructureSuggestion | undefined
): ExperienceRewriteRejectionCode | null {
  if (!suggestion) return "missing-output";
  if (suggestion.factId !== source.factId) return "invalid-fact-id";
  if (
    !Array.isArray(suggestion.bullets) ||
    suggestion.bullets.length < 1 ||
    suggestion.bullets.length > MAX_STRUCTURED_BULLETS_PER_SOURCE
  ) {
    return "invalid-bullet-count";
  }

  const outputs: string[] = [];
  for (const bullet of suggestion.bullets) {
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
            !source.text.includes(quote.trim())
      )
    ) {
      return "invalid-bullet-shape";
    }
    if (bullet.factId !== source.factId) return "invalid-fact-id";
    const text = bullet.text.trim();
    const evidenceQuotes = bullet.evidenceQuotes.map((quote) => quote.trim());
    if (!isCompleteActionBullet(text)) return "incomplete-or-unprofessional-bullet";
    if (unsupportedAnchors(text, evidenceQuotes).length > 0) return "unsupported-anchor";
    if (!hasGroundedWording(text, evidenceQuotes)) return "weak-evidence-overlap";
    outputs.push(text);
  }

  if (hasDuplicateBullets(outputs)) return "duplicate-accomplishment";
  if (missingSourceMetrics(source.text, outputs.join(" ")).length > 0) return "missing-source-metric";
  return null;
}

export function collectExperienceBulletsToRewrite(resume: ResolvedResume): ExperienceStructureSource[] {
  return resume.experience.flatMap((experience, experienceIndex) => {
    const entryChars = experience.bullets.reduce((total, bullet) => total + bullet.length, 0);
    const needsRestructuring =
      entryChars > 600 ||
      experience.bullets.length > 4 ||
      experience.bullets.some((bullet) => bullet.trim().length > MAX_EXPERIENCE_BULLET_CHARS);
    if (!needsRestructuring) return [];

    return experience.bullets.map((text, bulletIndex) => {
      const id = `experience-${experienceIndex}-bullet-${bulletIndex}`;
      return {
        id,
        factId: experience.sourceBulletIds?.[bulletIndex] ?? id,
        experienceIndex,
        bulletIndex,
        title: experience.title,
        company: experience.company,
        text,
      };
    });
  });
}

export function batchExperienceStructureSources(
  sources: ExperienceStructureSource[]
): ExperienceStructureSource[][] {
  const grouped = new Map<number, ExperienceStructureSource[]>();
  for (const source of sources) {
    const entrySources = grouped.get(source.experienceIndex) ?? [];
    entrySources.push(source);
    grouped.set(source.experienceIndex, entrySources);
  }

  const batches: ExperienceStructureSource[][] = [];
  for (const entrySources of grouped.values()) {
    let batch: ExperienceStructureSource[] = [];
    let sourceChars = 0;
    for (const source of entrySources) {
      if (source.text.length > MAX_EXPERIENCE_MICROBATCH_SOURCE_CHARS) continue;
      if (
        batch.length > 0 &&
        (batch.length >= MAX_EXPERIENCE_MICROBATCH_BULLETS ||
          sourceChars + source.text.length > MAX_EXPERIENCE_MICROBATCH_SOURCE_CHARS)
      ) {
        batches.push(batch);
        batch = [];
        sourceChars = 0;
      }
      batch.push(source);
      sourceChars += source.text.length;
    }
    if (batch.length > 0) batches.push(batch);
  }
  return batches;
}

export function restructureExperienceBullets(
  resume: ResolvedResume,
  suggestions: ExperienceStructureSuggestion[],
  rejectionOverrides: Partial<Record<string, ExperienceRewriteRejectionCode>> = {}
): ExperienceStructureResult {
  const sources = collectExperienceBulletsToRewrite(resume);
  const sourceById = new Map(sources.map((source) => [source.id, source]));
  const suggestionById = new Map(suggestions.map((suggestion) => [suggestion.id, suggestion]));
  let restructuredCount = 0;
  let fallbackCount = 0;
  let preservedOriginalCount = 0;
  let deduplicatedCount = 0;
  const rejectionCounts: Record<string, number> = {};

  const experience = resume.experience.map((entry, experienceIndex) => {
    const bullets: string[] = [];
    const sourceBulletIds: (string | null)[] = [];
    let rewrittenInRole = 0;
    let preservedInRole = 0;

    entry.bullets.forEach((sourceText, bulletIndex) => {
      const id = `experience-${experienceIndex}-bullet-${bulletIndex}`;
      const source = sourceById.get(id);
      const suggestion = source ? suggestionById.get(id) : undefined;
      const rejectionCode = source
        ? suggestion
          ? validateExperienceStructureSuggestion(source, suggestion)
          : rejectionOverrides[id] ?? "missing-output"
        : null;
      const valid = rejectionCode === null && suggestion ? suggestion.bullets : null;
      const replacement = valid?.map((bullet) => bullet.text.trim()) ??
        (source && sourceText.length > 420 ? splitPreservedOriginalBullet(sourceText) : [sourceText]);
      const preserveVerbatim = Boolean(source && !valid);

      if (valid) {
        restructuredCount++;
        rewrittenInRole++;
      } else if (source) {
        fallbackCount++;
        preservedOriginalCount++;
        preservedInRole++;
      }
      if (source && rejectionCode) {
        rejectionCounts[rejectionCode] = (rejectionCounts[rejectionCode] ?? 0) + 1;
      }

      for (const text of replacement) {
        const duplicateInRole = !preserveVerbatim && bullets.some((existing) =>
          areNearDuplicateExperienceBullets(existing, text)
        );
        if (duplicateInRole) {
          deduplicatedCount++;
          continue;
        }
        bullets.push(text);
        if (entry.sourceBulletIds) {
          sourceBulletIds.push(entry.sourceBulletIds[bulletIndex] ?? null);
        }
      }
    });

    let rewriteStatus: ExperienceRewriteStatus | undefined;
    if (rewrittenInRole > 0 && preservedInRole > 0) rewriteStatus = "partially_rewritten";
    else if (preservedInRole > 0) rewriteStatus = "preserved_original";
    else if (rewrittenInRole > 0) rewriteStatus = "rewritten";

    return {
      ...entry,
      bullets,
      ...(rewriteStatus ? { rewriteStatus } : {}),
      ...(entry.sourceBulletIds ? { sourceBulletIds } : {}),
    };
  });
  const unresolvedCount = experience.reduce(
    (count, entry) =>
      count + entry.bullets.filter((bullet) => bullet.trim().length > MAX_EXPERIENCE_BULLET_CHARS).length,
    0
  );
  const experienceBullets = experience.flatMap((entry) => entry.bullets);
  const projects = resume.projects.filter(
    (project) => !isProjectDuplicatedByExperience(project, experienceBullets)
  );

  return {
    resume: { ...resume, experience, projects },
    requestedCount: sources.length,
    restructuredCount,
    fallbackCount,
    preservedOriginalCount,
    unresolvedCount,
    deduplicatedCount,
    rejectionCounts,
  };
}
