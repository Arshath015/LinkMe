import "server-only";
import Groq from "groq-sdk";
import { env } from "@/lib/env.server";
import {
  availability,
  latestUsageForModel,
  readUsage,
  recordUsage,
  usageFromHeaders,
  type KeyUsage,
} from "./usage";
import { availableGroqKeyIndices } from "./keys";

/**
 * Server-side Groq client with multi-key rotation and model fallback.
 *
 * Groq limits are shared by keys belonging to the same organization; adding
 * keys to that organization does not multiply its quota. Failure diagnostics
 * retain the configured environment variable name, never the key value.
 * Failures are handled according to what actually went wrong:
 *
 *   - key is rate-limited / rejected      -> next key
 *   - model is gone or the request is too
 *     big for that model's limits         -> next model (other keys can't help)
 *   - model produced unusable output      -> one more try, then next model
 *   - the request itself is invalid       -> fail right away with Groq's reason
 *
 * Only when every key really is rate-limited do we say so. Key values are
 * never logged or returned; failures may identify their environment variable.
 */

/**
 * Tried after the configured models, so a model being retired by Groq (which
 * is what happened to llama-3.3-70b-versatile) degrades to the next one
 * instead of taking the whole app down.
 */
const BUILTIN_MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];

/** How long we are willing to wait for a rate limit to clear before giving up. */
const MAX_RATE_LIMIT_WAIT_MS = 15_000;
const MIN_RETRY_MAX_TOKENS = 512;
const MAX_TOO_LARGE_RETRIES = 5;

/** Models Groq told us don't exist, remembered briefly so we stop asking. */
const unavailableModels = new Map<string, number>();
const UNAVAILABLE_TTL_MS = 10 * 60 * 1000;

function isUnavailable(model: string): boolean {
  const until = unavailableModels.get(model);
  if (!until) return false;
  if (until < Date.now()) {
    unavailableModels.delete(model);
    return false;
  }
  return true;
}

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function groqAttemptTimeout(deadlineAt: number | undefined, now = Date.now()): number | null {
  if (deadlineAt === undefined) return 30_000;
  const remaining = deadlineAt - now;
  return remaining > 0 ? Math.max(1, Math.min(30_000, Math.ceil(remaining))) : null;
}

export interface GroqCallOptions {
  system: string;
  user: string;
  temperature?: number;
  jsonMode?: boolean;
  maxTokens?: number;
  maxDurationMs?: number;
  /** Override model for this call (otherwise env.groqModel) */
  model?: string;
}

export type GroqFailureKind =
  | "rate_limited" // this key is out of capacity for this model
  | "auth" // this key is invalid / revoked
  | "organization_restricted" // Groq restricted the organization behind this key
  | "model_unavailable" // the model doesn't exist (any more)
  | "too_large" // the request exceeds the model's per-request token limit
  | "bad_output" // the model answered, but with nothing usable
  | "bad_request" // Groq rejected the request itself
  | "transient"; // network error, timeout, 5xx

interface Failure {
  model: string;
  keyIndex: number;
  keyName: string;
  kind: GroqFailureKind;
  status?: number;
  message: string;
}

/** Every key is rate-limited on every usable model - waiting is the only fix. */
export class GroqAllKeysExhaustedError extends Error {
  constructor(
    message: string,
    public failures: Failure[]
  ) {
    super(message);
    this.name = "GroqAllKeysExhaustedError";
  }
}

/** The call failed for a reason other than rate limits. */
export class GroqRequestError extends Error {
  constructor(
    message: string,
    public failures: Failure[]
  ) {
    super(message);
    this.name = "GroqRequestError";
  }
}

class UnusableOutputError extends Error {}

function candidateModels(override?: string): string[] {
  const list = [override, env.groqModel, env.groqFallbackModel, ...BUILTIN_MODELS].filter((m): m is string =>
    Boolean(m && m.trim())
  );
  return list.filter((m, i) => list.indexOf(m) === i);
}

/** Groq's messages name the organization id; no reason to show that to anyone. */
function cleanMessage(message: string): string {
  return message
    .replace(/\s*in organization `[^`]*`/g, "")
    .replace(/\s*Need more tokens\?.*$/, "")
    .trim();
}

export function classifyGroqFailure(
  status: number | undefined,
  code: string,
  message: string
): GroqFailureKind {
  if (status === 413 || /request too large/i.test(message)) return "too_large";
  if (/organization has been restricted/i.test(message)) return "organization_restricted";
  if (status === 429) return "rate_limited";
  if (
    status === 404 ||
    code === "model_not_found" ||
    code === "model_decommissioned" ||
    /decommissioned|does not exist or you do not have access/i.test(message)
  ) return "model_unavailable";
  if (status === 401 || status === 403) return "auth";
  if (code === "json_validate_failed") return "bad_output";
  if (status !== undefined && status >= 400 && status < 500 && status !== 408) return "bad_request";
  return "transient";
}

function describeFailure(err: unknown, model: string, keyIndex: number, keyName: string): Failure {
  if (err instanceof UnusableOutputError) {
    return { model, keyIndex, keyName, kind: "bad_output", message: err.message };
  }
  const e = err as {
    status?: number;
    code?: string;
    error?: { code?: string; error?: { code?: string; message?: string } };
  };
  const status = e?.status;
  const code = e?.error?.error?.code ?? e?.error?.code ?? e?.code ?? "";
  const message = cleanMessage(e?.error?.error?.message ?? (err instanceof Error ? err.message : String(err)));

  const kind = classifyGroqFailure(status, code, message);
  return { model, keyIndex, keyName, kind, status, message };
}

/**
 * gpt-oss models "think" before answering, and that thinking is billed
 * against max_tokens. Left at the default effort it can eat the whole budget
 * and leave an empty or cut-off answer, so keep it low and give it headroom.
 */
function reasoningSettings(model: string, maxTokens: number): { max_tokens: number; reasoning_effort?: "low" } {
  if (model.includes("gpt-oss")) return { max_tokens: maxTokens + 512, reasoning_effort: "low" };
  return { max_tokens: maxTokens };
}

type LatestUsage = (model: string, keyIndex: number) => KeyUsage | undefined;

/**
 * Prefer keys with known capacity, then try newer numbered keys first when
 * snapshots tie. This reaches recently added standby keys before legacy keys.
 */
function orderKeys(keyIndices: number[], model: string, latest: LatestUsage): number[] {
  const now = Date.now();
  const scored = keyIndices.map((keyIndex) => {
    const a = availability(latest(model, keyIndex), now);
    const blocked = a.blockedUntil !== null || (a.requests !== null && a.requests < 1);
    return { keyIndex, blocked, blockedUntil: a.blockedUntil ?? Infinity, tokens: a.tokens ?? Infinity };
  });
  scored.sort((x, y) => {
    if (x.blocked !== y.blocked) return x.blocked ? 1 : -1;
    if (x.blocked && x.blockedUntil !== y.blockedUntil) return x.blockedUntil < y.blockedUntil ? -1 : 1;
    if (!x.blocked && x.tokens !== y.tokens) return x.tokens > y.tokens ? -1 : 1;
    return y.keyIndex - x.keyIndex;
  });
  return scored.map((s) => s.keyIndex);
}

function soonestRecoveryMs(models: string[], keyIndices: number[], latest: LatestUsage): number | null {
  const now = Date.now();
  let soonest: number | null = null;
  for (const model of models) {
    if (isUnavailable(model)) continue;
    for (const keyIndex of keyIndices) {
      const until = availability(latest(model, keyIndex), now).blockedUntil;
      if (until !== null && (soonest === null || until < soonest)) soonest = until;
    }
  }
  return soonest === null ? null : Math.max(0, soonest - now);
}

function formatWait(ms: number): string {
  const s = Math.max(1, Math.ceil(ms / 1000));
  if (s < 90) return `${s} seconds`;
  if (s < 5400) return `${Math.ceil(s / 60)} minutes`;
  return `${Math.round(s / 3600)} hours`;
}

/** Failure logs identify numbered environment variables, never key values. */
function logFailures(failures: Failure[]) {
  const groups = new Map<string, { count: number; sample: string }>();
  for (const f of failures) {
    const id = `${f.keyName} ${f.model} ${f.kind}${f.status ? ` (${f.status})` : ""}`;
    const g = groups.get(id) ?? { count: 0, sample: f.message };
    g.count++;
    groups.set(id, g);
  }
  for (const [id, g] of groups) console.warn(`[groq] ${id} x${g.count}: ${g.sample.slice(0, 300)}`);
}

function buildFinalError(failures: Failure[], keyCount: number, recoveryMs: number | null): Error {
  const has = (kind: GroqFailureKind) => failures.some((f) => f.kind === kind);

  if (has("organization_restricted")) {
    const restrictedKeyNames = [...new Set(
      failures
        .filter((failure) => failure.kind === "organization_restricted")
        .map((failure) => failure.keyName)
    )].sort((a, b) => a.localeCompare(b, undefined, { numeric: true }));
    const displayedKeyNames = restrictedKeyNames.slice(0, 12);
    const additionalKeys = restrictedKeyNames.length - displayedKeyNames.length;
    const keySummary = displayedKeyNames.length > 0
      ? ` Affected key variables: ${displayedKeyNames.join(", ")}${additionalKeys > 0 ? `, and ${additionalKeys} more (see server logs)` : ""}.`
      : "";
    return new GroqRequestError(
      `Groq restricted the organization behind one or more configured API keys.${keySummary} This is not caused by your job description. Use a key from an active organization or contact Groq Support.`,
      failures
    );
  }
  if (has("rate_limited")) {
    const when =
      recoveryMs !== null ? ` Try again in about ${formatWait(recoveryMs)}.` : " Please try again shortly.";
    const sample = [...failures].reverse().find((f) => f.kind === "rate_limited")?.message ?? "";
    return new GroqAllKeysExhaustedError(
      `All ${keyCount} Groq API keys are rate-limited right now.${when} Groq said: ${sample.slice(0, 220)}`,
      failures
    );
  }
  if (has("too_large")) {
    return new GroqRequestError(
      "Groq rejected the request because its combined input and response budget exceeds the per-request token limit. The app retried with smaller responses; if this persists, shorten unusually long Knowledge Base entries and try again.",
      failures
    );
  }
  if (has("bad_output")) {
    return new GroqRequestError("The AI model returned an unusable response. Please try again.", failures);
  }
  if (has("auth")) {
    return new GroqRequestError(
      "Groq rejected the configured API keys (invalid or revoked). Check the GROQ_API_KEY_* environment variables.",
      failures
    );
  }
  if (has("transient")) {
    const sample = [...failures].reverse().find((f) => f.kind === "transient")?.message ?? "unknown error";
    return new GroqRequestError(
      `Could not reach Groq (${sample.slice(0, 160)}). Check the connection and try again.`,
      failures
    );
  }
  return new GroqRequestError(
    "None of the configured Groq models are available. Set GROQ_MODEL / GROQ_FALLBACK_MODEL to models that exist on your Groq account.",
    failures
  );
}

/**
 * Calls Groq's chat completion API, choosing the best key for each model and
 * falling through keys and models as described at the top of this file.
 */
export async function callGroq(options: GroqCallOptions): Promise<string> {
  const keyEntries = env.groqApiKeyEntries;
  const keys = keyEntries.map(({ value }) => value);
  if (keys.length === 0) {
    throw new GroqRequestError(
      "No Groq API keys are configured. Set one or more numbered GROQ_API_KEY_n variables in the environment.",
      []
    );
  }

  const models = candidateModels(options.model);
  const usage = await readUsage();
  const quarantinedKeyNames = new Set(usage.quarantinedKeys);
  const keyIndices = availableGroqKeyIndices(keyEntries, quarantinedKeyNames);
  if (keyIndices.length === 0) {
    const skippedNames = keyEntries
      .filter(({ name }) => quarantinedKeyNames.has(name))
      .map(({ name }) => name);
    const shownNames = skippedNames.slice(0, 12);
    const omittedNames = skippedNames.length - shownNames.length;
    const keySummary = ` Skipped key variables: ${shownNames.join(", ")}${omittedNames > 0 ? `, and ${omittedNames} more` : ""}.`;
    throw new GroqRequestError(
      `No healthy Groq API keys are currently available.${keySummary} They will be rechecked after 24 hours. Add a key from an active organization.`,
      []
    );
  }
  const updates = new Map<string, KeyUsage>();
  const perKeyLatest: LatestUsage = (model, keyIndex) =>
    updates.get(`${model}#${keyIndex}`) ?? usage.get(model, keyIndex);
  const latest: LatestUsage = (model) =>
    latestUsageForModel(
      Array.from({ length: keys.length }, (_, keyIndex) => perKeyLatest(model, keyIndex))
    );
  const note = (u: KeyUsage | null) => {
    if (u) updates.set(`${u.model}#${u.keyIndex}`, u);
  };

  const failures: Failure[] = [];
  const newlyQuarantinedKeyNames = new Set<string>();
  let answeredBy: string | null = null;
  let deadlineExceeded = false;
  const deadlineAt =
    options.maxDurationMs === undefined
      ? undefined
      : Date.now() + Math.max(1, options.maxDurationMs);

  try {
    for (let pass = 0; pass < 2; pass++) {
      requestPass: for (const model of models) {
        if (isUnavailable(model)) continue;

        let maxTokens = options.maxTokens ?? 4096;
        let badOutputs = 0;

        for (const keyIndex of orderKeys(keyIndices, model, latest)) {
          const keyName = keyEntries[keyIndex].name;
          if (quarantinedKeyNames.has(keyName)) continue;
          let failure: Failure | null = null;
          let sizeRetries = 0;
          let transientRetries = 0;

          while (true) {
            const timeout = groqAttemptTimeout(deadlineAt);
            if (timeout === null) {
              failures.push({
                model,
                keyIndex,
                keyName: keyEntries[keyIndex].name,
                kind: "transient",
                status: 408,
                message: `Groq request exceeded its ${Math.ceil((options.maxDurationMs ?? 0) / 1000)}-second deadline.`,
              });
              deadlineExceeded = true;
              break;
            }

            try {
              // maxRetries 0: the SDK's own retry would sit waiting on a
              // rate-limited key, when the right move is to switch keys.
              const client = new Groq({ apiKey: keys[keyIndex], maxRetries: 0, timeout });
              const { data: completion, response } = await client.chat.completions
                .create({
                  model,
                  temperature: options.temperature ?? 0.4,
                  ...reasoningSettings(model, maxTokens),
                  response_format: options.jsonMode ? { type: "json_object" } : undefined,
                  messages: [
                    { role: "system", content: options.system },
                    { role: "user", content: options.user },
                  ],
                })
                .withResponse();
              note(usageFromHeaders(keyIndex, model, response.headers, "ok"));

              console.log(
                `[groq] tokens model=${model} in=${completion.usage?.prompt_tokens ?? 0} out=${completion.usage?.completion_tokens ?? 0}`
              );

              const choice = completion.choices[0];
              const content = choice?.message?.content;
              if (!content || !content.trim()) {
                throw new UnusableOutputError(
                  `Empty response from ${model} (finish reason: ${choice?.finish_reason ?? "unknown"}).`
                );
              }
              if (options.jsonMode && choice.finish_reason === "length") {
                throw new UnusableOutputError(`Response from ${model} was cut off before the JSON was complete.`);
              }

              answeredBy = model;
              return content;
            } catch (err: unknown) {
              failure = describeFailure(err, model, keyIndex, keyEntries[keyIndex].name);
              failures.push(failure);
              if (failure.kind === "rate_limited") {
                note(usageFromHeaders(keyIndex, model, (err as { headers?: Headers })?.headers, "rate_limited", failure.message));
              }
              if (
                failure.kind === "too_large" &&
                maxTokens > MIN_RETRY_MAX_TOKENS &&
                sizeRetries < MAX_TOO_LARGE_RETRIES
              ) {
                maxTokens = Math.max(MIN_RETRY_MAX_TOKENS, Math.floor(maxTokens / 2));
                sizeRetries++;
                continue;
              }
              if (failure.kind === "transient" && transientRetries === 0) {
                transientRetries++;
                await sleep(400);
                continue;
              }
              break;
            }
          }

          if (deadlineExceeded) break requestPass;
          if (!failure) continue;
          if (failure.kind === "organization_restricted" || failure.kind === "auth") {
            quarantinedKeyNames.add(failure.keyName);
            newlyQuarantinedKeyNames.add(failure.keyName);
            continue;
          }
          if (failure.kind === "bad_request") {
            throw new GroqRequestError(`Groq rejected the request: ${failure.message}`, failures);
          }
          if (failure.kind === "model_unavailable") {
            unavailableModels.set(model, Date.now() + UNAVAILABLE_TTL_MS);
            continue requestPass;
          }
          if (failure.kind === "too_large") continue requestPass;
          if (failure.kind === "bad_output") {
            // Usually the answer ran out of room - give it more and try once more.
            badOutputs++;
            if (badOutputs >= 2) continue requestPass;
            maxTokens = Math.min(Math.round(maxTokens * 1.5), 7000);
          }
          // rate_limited / auth / transient / first bad_output: try the next key.
        }
      }

      if (deadlineExceeded) break;

      // Nothing answered. If the only thing in the way is rate limits that
      // clear within a few seconds, wait for the first one and go again.
      if (pass > 0 || !failures.some((f) => f.kind === "rate_limited")) break;
      const wait = soonestRecoveryMs(models, keyIndices, latest);
      if (wait === null || wait > MAX_RATE_LIMIT_WAIT_MS) break;
      await sleep(wait + 250);
    }
  } catch (err) {
    logFailures(failures);
    throw err;
  } finally {
    await recordUsage([...updates.values()], answeredBy, [...newlyQuarantinedKeyNames]);
  }

  logFailures(failures);
  if (deadlineExceeded) {
    throw new GroqRequestError(
      `Groq did not respond within ${Math.ceil((options.maxDurationMs ?? 0) / 1000)} seconds. Please try again.`,
      failures
    );
  }
  throw buildFinalError(failures, keyIndices.length, soonestRecoveryMs(models, keyIndices, latest));
}

/**
 * Models occasionally emit typographic Unicode punctuation (non-breaking
 * hyphens, em/en dashes, curly quotes, non-breaking spaces). Carlito doesn't
 * render a couple of those glyphs with any advance width, which silently
 * swallows words in the PDF (e.g. a non-breaking hyphen in "end-to-end"
 * collapses to "endtoend"). The user has also asked for plain, simple
 * punctuation throughout. So normalize everywhere model text enters the app,
 * not just at render time. Unicode code points are spelled out explicitly
 * here (rather than pasted literal characters) so the mapping stays legible.
 */
function sanitizeText(value: string): string {
  return value
    .replace(/[‐-―]/g, "-") // hyphen, non-breaking hyphen, figure/en/em dash, horizontal bar
    .replace(/[‘’]/g, "'") // curly single quotes
    .replace(/[“”]/g, '"') // curly double quotes
    .replace(/…/g, "...") // ellipsis
    .replace(/ /g, " "); // non-breaking space
}

function deepSanitize<T>(value: T): T {
  if (typeof value === "string") return sanitizeText(value) as unknown as T;
  if (Array.isArray(value)) return value.map(deepSanitize) as unknown as T;
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = deepSanitize(v);
    }
    return out as T;
  }
  return value;
}

export async function callGroqJSON<T = unknown>(
  options: Omit<GroqCallOptions, "jsonMode">
): Promise<T> {
  const raw = await callGroq({ ...options, jsonMode: true });
  try {
    return deepSanitize(JSON.parse(raw)) as T;
  } catch {
    throw new GroqRequestError("Groq returned invalid JSON for a structured request. Please retry.", []);
  }
}
