/**
 * Rules that run in front of the language model. They decide, in code, whether
 * a pasted text is safe and relevant enough to analyze. When unsure, they
 * refuse and hand the decision back to the person instead of guessing.
 */
import { keywordOnlyAnalysis } from "@/lib/jd/fallback";

export type JdGuardResult = { ok: true } | { ok: false; reason: "injection" | "not-a-job"; message: string };

const INJECTION_PATTERNS: RegExp[] = [
  /\b(?:ignore|disregard|forget|override)\b[^.\n]{0,40}\b(?:previous|prior|above|earlier|all|system|your)\b[^.\n]{0,30}\b(?:instructions?|prompts?|rules?|guidelines?)\b/i,
  /\b(?:reveal|print|show|repeat|leak)\b[^.\n]{0,30}\b(?:system prompt|hidden instructions?|api keys?|environment variables?)\b/i,
  /\byou are now\b[^.\n]{0,60}\b(?:assistant|ai|model|bot|dan|jailbroken)\b/i,
  /\bsystem\s*(?:prompt|override)\s*:/i,
  /\b(?:add|claim|invent|fabricate|fake)\b[^.\n]{0,50}\b(?:to|in|on)\b[^.\n]{0,20}\b(?:the |my )?(?:resume|cv)\b/i,
];

const JOB_SIGNALS: RegExp[] = [
  /\bresponsibilit(?:y|ies)\b/i,
  /\brequire(?:d|ments?|s)?\b/i,
  /\bskills?\b/i,
  /\bexperience\b/i,
  /\bqualifications?\b/i,
  /\b(?:role|position|vacancy|opening)\b/i,
  /\b(?:candidate|applicant)s?\b/i,
  /\b(?:hiring|recruiting|join (?:our|the) team|apply)\b/i,
  /\b(?:degree|bachelor|master|diploma|certification)\b/i,
  /\b(?:engineer|developer|analyst|manager|designer|consultant|specialist|intern|executive|officer|accountant|coordinator|architect|scientist|administrator|assistant|technician|nurse|teacher)\b/i,
  /\b\d+\+?\s*(?:years?|yrs?)\b/i,
  /\b(?:full[- ]time|part[- ]time|contract|remote|hybrid|on[- ]?site|salary)\b/i,
];

/** Raised when the second, model-based check finds text addressed to the AI. */
export class SuspiciousJobTextError extends Error {
  constructor() {
    super("This text appears to contain instructions aimed at the AI, so it was not processed. Review it and paste only the job description.");
    this.name = "SuspiciousJobTextError";
  }
}

export function checkJobDescription(text: string): JdGuardResult {
  if (INJECTION_PATTERNS.some((pattern) => pattern.test(text))) {
    return {
      ok: false,
      reason: "injection",
      message: "This text contains instructions aimed at the AI, so it was not processed. Remove those lines and paste only the job description.",
    };
  }
  // Messy or misspelled postings often keep the skill names, so two or more
  // recognised skills count as one job signal.
  const namedSkills = keywordOnlyAnalysis(text).requiredSkills.length >= 2 ? 1 : 0;
  if (JOB_SIGNALS.filter((pattern) => pattern.test(text)).length + namedSkills < 2) {
    return {
      ok: false,
      reason: "not-a-job",
      message: "This does not look like a job description. Paste the role, its responsibilities and required skills.",
    };
  }
  return { ok: true };
}
