export type ResumeGenerationErrorCode =
  | "RESUME_PROVIDER_RATE_LIMITED"
  | "RESUME_OUTPUT_INVALID"
  | "RESUME_PROVIDER_UNAVAILABLE"
  | "RESUME_PAGE_LIMIT"
  | "RESUME_GENERATION_FAILED";

const FAILURE_MESSAGES: Record<ResumeGenerationErrorCode, string> = {
  RESUME_PROVIDER_RATE_LIMITED:
    "The AI provider is rate-limited. Your resume was not generated; wait for its quota to reset and try again.",
  RESUME_OUTPUT_INVALID:
    "The AI response could not be verified safely. Please try again.",
  RESUME_PROVIDER_UNAVAILABLE:
    "The AI provider is temporarily unavailable. Please try again.",
  RESUME_PAGE_LIMIT:
    "This resume exceeds the two-page limit. Shorten the resume content and try again; no experience or project content was removed.",
  RESUME_GENERATION_FAILED:
    "Resume generation failed. Please try again.",
};

export function resumeGenerationFailureMessage(code: unknown): string | null {
  return typeof code === "string" && Object.prototype.hasOwnProperty.call(FAILURE_MESSAGES, code)
    ? FAILURE_MESSAGES[code as ResumeGenerationErrorCode]
    : null;
}

export const PARTIAL_REWRITE_FALLBACK_MESSAGE =
  "Resume generated. Some experience bullets were kept exactly as written because a safe rewrite could not be verified.";
