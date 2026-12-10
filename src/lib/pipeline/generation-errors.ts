import "server-only";
import {
  GroqAllKeysExhaustedError,
  GroqRequestError,
  type Failure,
} from "@/lib/groq/client";
import {
  resumeGenerationFailureMessage,
  type ResumeGenerationErrorCode,
} from "@/lib/pipeline/generation-messages";

export interface ResumeGenerationFailure {
  code: ResumeGenerationErrorCode;
  status: number;
  message: string;
  retryAfterSeconds?: number;
  diagnostics: {
    failureCount: number;
    httpStatuses: number[];
    finishReasons: string[];
    rateLimitHeaders: NonNullable<Failure["rateLimitHeaders"]>[];
  };
}

export class ResumePageLimitError extends Error {
  constructor() {
    super("Resume content exceeds the two-page limit.");
    this.name = "ResumePageLimitError";
  }
}

function providerFailures(error: unknown): Failure[] | null {
  if (error instanceof GroqAllKeysExhaustedError || error instanceof GroqRequestError) {
    return error.failures;
  }
  return null;
}

export function resumeGenerationFailure(error: unknown): ResumeGenerationFailure {
  const failures = providerFailures(error) ?? [];
  let code: ResumeGenerationErrorCode;
  let status: number;
  let retryAfterSeconds: number | undefined;

  if (error instanceof ResumePageLimitError) {
    code = "RESUME_PAGE_LIMIT";
    status = 422;
  } else if (error instanceof GroqAllKeysExhaustedError) {
    code = "RESUME_PROVIDER_RATE_LIMITED";
    status = 429;
    const retryValues = failures
      .filter((failure) => failure.kind === "rate_limited")
      .map((failure) => failure.rateLimitHeaders?.retryAfterSeconds)
      .filter((value): value is number => typeof value === "number" && Number.isFinite(value));
    if (retryValues.length) retryAfterSeconds = Math.max(1, Math.ceil(Math.max(...retryValues)));
  } else if (error instanceof GroqRequestError && ["bad_output", "truncated", "bad_request"].includes(error.failureKind)) {
    code = "RESUME_OUTPUT_INVALID";
    status = 502;
  } else if (error instanceof GroqRequestError) {
    code = "RESUME_PROVIDER_UNAVAILABLE";
    status = error.failureKind === "timeout" ? 504 : 503;
  } else {
    code = "RESUME_GENERATION_FAILED";
    status = 500;
  }

  return {
    code,
    status,
    message: resumeGenerationFailureMessage(code) ?? "Resume generation failed. Please try again.",
    ...(retryAfterSeconds ? { retryAfterSeconds } : {}),
    diagnostics: {
      failureCount: failures.length,
      httpStatuses: [...new Set(failures.map((failure) => failure.status).filter((value): value is number => typeof value === "number"))],
      finishReasons: [...new Set(failures.map((failure) => failure.finishReason).filter((value): value is string => !!value))],
      rateLimitHeaders: failures.flatMap((failure) =>
        failure.rateLimitHeaders ? [failure.rateLimitHeaders] : []
      ),
    },
  };
}
