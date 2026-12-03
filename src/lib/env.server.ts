import "server-only";
import { collectGroqKeys as readGroqKeys } from "@/lib/groq/keys";

/**
 * Server-only environment access. Never import this from a 'use client' component -
 * the `server-only` package makes that a build-time error.
 */

function collectGroqKeys(): string[] {
  return readGroqKeys(process.env);
}

export const env = {
  get groqApiKeys() {
    return collectGroqKeys();
  },
  get groqModel() {
    return process.env.GROQ_MODEL || "openai/gpt-oss-120b";
  },
  get groqFallbackModel() {
    return process.env.GROQ_FALLBACK_MODEL || "qwen/qwen3.8-27b";
  },
  get blobToken() {
    return process.env.BLOB_READ_WRITE_TOKEN || "";
  },
  get appPassword() {
    return process.env.APP_PASSWORD || "";
  },
  get legacyOwnerEmail() {
    return process.env.LEGACY_OWNER_EMAIL?.trim().toLowerCase() || "";
  },
};
