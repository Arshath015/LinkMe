import "server-only";
import Groq from "groq-sdk";
import type { ChatCompletionCreateParams } from "groq-sdk/resources/chat/completions";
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
import { orgModelCooldownKey } from "./usage";

/**
 * Server-side Groq client with multi-key rotation and model fallback.
 *
 * Groq limits are shared by keys belonging to the same organization; adding
 * keys to that organization does not multiply its quota. Failure diagnostics
 * retain the configured environment variable name, never the key value.
 * Failures are handled with bounded key/model fallbacks. Because Groq does not
 * expose a reliable key-to-organization mapping, a 429 cools down that model
 * across the configured key pool and moves to a different model family.
 */

/**
 * Tried after the configured models, so a model being retired by Groq (which
 * is what happened to llama-3.3-70b-versatile) degrades to the next one
 * instead of taking the whole app down.
 */
const BUILTIN_MODELS = ["openai/gpt-oss-120b", "qwen/qwen3.8-27b", "openai/gpt-oss-20b"];

/** How long we are willing to wait for a rate limit to clear before giving up. */
const MIN_RETRY_MAX_TOKENS = 512;
const MAX_TOO_LARGE_RETRIES = 5;
const STRICT_JSON_SCHEMA_MODELS = new Set([
  "openai/gpt-oss-20b",
  "openai/gpt-oss-120b",
  "qwen/qwen3.8-27b",
  "meta-models/muse-spark-open",
]);

type JsonSchemaResponseFormat = Extract<
  NonNullable<ChatCompletionCreateParams["response_format"]>,
  { type: "json_schema" }
>;
export type GroqJsonSchema = JsonSchemaResponseFormat["json_schema"];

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
  deadlineAt?: number;
  jsonSchema?: Omit<GroqJsonSchema, "strict">;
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
  | "truncated"
  | "timeout"
  | "bad_request" // Groq rejected the request itself
  | "transient" // network error, 5xx
  | "provider_error";

export interface Failure {
  model: string;
  keyIndex: number;
  keyName: string;
  kind: GroqFailureKind;
  status?: number;
  message: string;
  finishReason?: string;
  rateLimitHeaders?: Pick<
    KeyUsage,
    | "limitRequests"
    | "remainingRequests"
    | "resetRequestsSeconds"
    | "limitTokens"
    | "remainingTokens"
    | "resetTokensSeconds"
    | "retryAfterSeconds"
  >;
}

/** Every key is rate-limited on every usable model - waiting is the only fix. */
export class GroqAllKeysExhaustedError extends Error {
  readonly failureKind = "rate_limited" as const;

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
    public failures: Failure[],
    public failureKind: GroqFailureKind = "provider_error"
  ) {
    super(message);
    this.name = "GroqRequestError";
  }
}

class UnusableOutputError extends Error {
  constructor(
    message: string,
    readonly failureKind: "bad_output" | "truncated"
  ) {
    super(message);
    this.name = "UnusableOutputError";
  }
}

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
  if (status === 408 || /timed?\s*out|timeout|aborted/i.test(message)) return "timeout";
  if (code === "json_validate_failed") return "bad_output";
  if (status !== undefined && status >= 400 && status < 500 && status !== 408) return "bad_request";
  return "transient";
}

function describeFailure(err: unknown, model: string, keyIndex: number, keyName: string): Failure {
  if (err instanceof UnusableOutputError) {
    return { model, keyIndex, keyName, kind: err.failureKind, message: err.message };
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

function supportsStrictJsonSchema(model: string): boolean {
  return STRICT_JSON_SCHEMA_MODELS.has(model);
}

function shouldFallbackToJsonObject(failure: Failure): boolean {
  return failure.status === 400;
}

function modelFamily(model: string): string {
  if (model.includes("gpt-oss")) return "gpt-oss";
  if (model.startsWith("qwen/")) return "qwen";
  return model.split("/")[0] ?? model;
}

function rateLimitHeaders(usage: KeyUsage | null): Failure["rateLimitHeaders"] {
  if (!usage) return undefined;
  const {
    limitRequests,
    remainingRequests,
    resetRequestsSeconds,
    limitTokens,
    remainingTokens,
    resetTokensSeconds,
    retryAfterSeconds,
  } = usage;
  return {
    limitRequests,
    remainingRequests,
    resetRequestsSeconds,
    limitTokens,
    remainingTokens,
    resetTokensSeconds,
    retryAfterSeconds,
  };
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

/** Failure logs contain only model, status, counts, timing, and quota headers. */
function logFailures(failures: Failure[], elapsedMs: number) {
  const groups = new Map<string, { count: number; rateLimitHeaders?: Failure["rateLimitHeaders"] }>();
  for (const f of failures) {
    const id = `${f.model}|${f.kind}|${f.status ?? 0}|${f.finishReason ?? ""}`;
    const g = groups.get(id) ?? { count: 0 };
    g.count++;
    if (f.rateLimitHeaders) g.rateLimitHeaders = f.rateLimitHeaders;
    groups.set(id, g);
  }
  console.warn("[groq]", JSON.stringify({
    event: "provider_failures",
    elapsedMs,
    failures: [...groups].map(([id, value]) => {
      const [model, kind, status, finishReason] = id.split("|");
      return {
        model,
        kind,
        status: Number(status) || null,
        finishReason: finishReason || null,
        count: value.count,
        rateLimitHeaders: value.rateLimitHeaders,
      };
    }),
  }));
}

function buildFinalError(failures: Failure[]): Error {
  const has = (kind: GroqFailureKind) => failures.some((f) => f.kind === kind);

  if (has("organization_restricted")) {
    return new GroqRequestError(
      "Groq restricted the organization behind one or more configured API keys. Use a key from an active organization or contact Groq Support.",
      failures,
      "organization_restricted"
    );
  }
  if (has("timeout")) {
    return new GroqRequestError("Groq did not respond before the analysis deadline.", failures, "timeout");
  }
  if (has("rate_limited")) {
    return new GroqAllKeysExhaustedError(
      "Groq rate limits prevented this analysis. The app tried available model fallbacks and will honor the provider retry window.",
      failures
    );
  }
  if (has("too_large")) {
    return new GroqRequestError(
      "Groq rejected an analysis request as too large. Please shorten unusually long Knowledge Base entries and try again.",
      failures,
      "too_large"
    );
  }
  if (has("truncated")) {
    return new GroqRequestError("Groq responses were truncated before the analysis could be verified.", failures, "truncated");
  }
  if (has("bad_output")) {
    return new GroqRequestError("The AI model returned an unusable response. Please try again.", failures, "bad_output");
  }
  if (has("auth")) {
    return new GroqRequestError(
      "Groq rejected the configured API keys (invalid or revoked).",
      failures,
      "auth"
    );
  }
  if (has("transient")) {
    return new GroqRequestError(
      "Could not reach Groq. Check the connection and try again.",
      failures,
      "transient"
    );
  }
  return new GroqRequestError(
    "None of the configured Groq models are available.",
    failures,
    "model_unavailable"
  );
}

/**
 * Calls Groq's chat completion API, choosing the best key for each model and
 * falling through keys and models as described at the top of this file.
 */
export async function callGroq(options: GroqCallOptions): Promise<string> {
  const callStartedAt = Date.now();
  const perCallDeadline = options.maxDurationMs === undefined
    ? undefined
    : callStartedAt + Math.max(1, options.maxDurationMs);
  const deadlineAt = options.deadlineAt === undefined
    ? perCallDeadline
    : Math.min(options.deadlineAt, perCallDeadline ?? Number.POSITIVE_INFINITY);
  const keyEntries = env.groqApiKeyEntries;
  const keys = keyEntries.map(({ value }) => value);
  if (keys.length === 0) {
    throw new GroqRequestError(
      "No Groq API keys are configured. Set one or more numbered GROQ_API_KEY_n variables in the environment.",
      [],
      "provider_error"
    );
  }

  const models = candidateModels(options.model);
  const usage = await readUsage();
  const quarantinedKeyNames = new Set(usage.quarantinedKeys);
  const keyIndices = availableGroqKeyIndices(keyEntries, quarantinedKeyNames);
  if (keyIndices.length === 0) {
    throw new GroqRequestError(
      "No healthy Groq API keys are currently available. They will be rechecked after 24 hours.",
      [],
      "auth"
    );
  }
  const updates = new Map<string, KeyUsage>();
  const perKeyLatest: LatestUsage = (model, keyIndex) =>
    updates.get(`${model}#${keyIndex}`) ?? usage.get(model, keyIndex);
  const latest: LatestUsage = (model, keyIndex) => {
    const orgBucket = keyEntries[keyIndex].orgBucket;
    return latestUsageForModel(
      keyIndices
        .filter((index) => keyEntries[index].orgBucket === orgBucket)
        .map((index) => perKeyLatest(model, index))
    );
  };
  const note = (u: KeyUsage | null) => {
    if (u) updates.set(`${u.model}#${u.keyIndex}`, u);
  };

  const failures: Failure[] = [];
  const newlyQuarantinedKeyNames = new Set<string>();
  let answeredBy: string | null = null;
  let deadlineExceeded = false;
  const rateLimitedUntilByOrgModel: Record<string, number> = {};
  const orgBuckets = new Set(keyIndices.map((index) => keyEntries[index].orgBucket));

  try {
    const pendingModels = [...models];
    let lastRateLimitedFamily: string | null = null;
    modelPass: while (pendingModels.length > 0) {
      let modelIndex = 0;
      if (lastRateLimitedFamily) {
        const differentFamilyIndex = pendingModels.findIndex(
          (model) => modelFamily(model) !== lastRateLimitedFamily
        );
        if (differentFamilyIndex >= 0) modelIndex = differentFamilyIndex;
      }
      const [model] = pendingModels.splice(modelIndex, 1);
      if (!model || isUnavailable(model)) continue;

      const cooledBuckets = new Set(
        [...orgBuckets].filter((orgBucket) => (usage.rateLimitedUntil(model, orgBucket) ?? 0) > Date.now())
      );
      if (cooledBuckets.size === orgBuckets.size) {
        failures.push({
          model,
          keyIndex: 0,
          keyName: "",
          kind: "rate_limited",
          status: 429,
          message: "All configured organization buckets are in this model's provider retry window.",
        });
        lastRateLimitedFamily = modelFamily(model);
        continue;
      }

      let maxTokens = options.maxTokens ?? 4096;
      let badOutputs = 0;
      let allOrgBucketsRateLimited = false;
      for (const keyIndex of orderKeys(keyIndices, model, latest)) {
        const keyName = keyEntries[keyIndex].name;
        const orgBucket = keyEntries[keyIndex].orgBucket;
        if (cooledBuckets.has(orgBucket)) continue;
        const storedCooldown = usage.rateLimitedUntil(model, orgBucket);
        if (storedCooldown && storedCooldown > Date.now()) {
          cooledBuckets.add(orgBucket);
          continue;
        }
        if (quarantinedKeyNames.has(keyName)) continue;
        let failure: Failure | null = null;
        let sizeRetries = 0;
        let transientRetries = 0;
        let forceJsonObject = !options.jsonSchema || !supportsStrictJsonSchema(model);

        while (true) {
          const timeout = groqAttemptTimeout(deadlineAt);
          if (timeout === null) {
            failure = {
              model,
              keyIndex,
              keyName,
              kind: "timeout",
              status: 408,
              message: "The shared request deadline expired.",
            };
            failures.push(failure);
            deadlineExceeded = true;
            break;
          }

          const usingStrictSchema = Boolean(options.jsonSchema && !forceJsonObject);
          const responseFormat: ChatCompletionCreateParams["response_format"] = options.jsonSchema
            ? usingStrictSchema
              ? {
                  type: "json_schema",
                  json_schema: { ...options.jsonSchema, strict: true },
                }
              : { type: "json_object" }
            : options.jsonMode
              ? { type: "json_object" }
              : undefined;

          try {
            const client = new Groq({ apiKey: keys[keyIndex], maxRetries: 0, timeout });
            const { data: completion, response } = await client.chat.completions
              .create({
                model,
                temperature: options.temperature ?? 0.4,
                ...reasoningSettings(model, maxTokens),
                response_format: responseFormat,
                messages: [
                  { role: "system", content: options.system },
                  { role: "user", content: options.user },
                ],
              })
              .withResponse();
            note(usageFromHeaders(keyIndex, model, response.headers, "ok"));

            const choice = completion.choices[0];
            const content = choice?.message?.content;
            console.info("[groq]", JSON.stringify({
              event: "completion",
              model,
              inputTokens: completion.usage?.prompt_tokens ?? 0,
              outputTokens: completion.usage?.completion_tokens ?? 0,
              finishReason: choice?.finish_reason ?? "unknown",
              elapsedMs: Date.now() - callStartedAt,
            }));
            if (!content || !content.trim()) {
              throw new UnusableOutputError("Empty model response.", "bad_output");
            }
            if ((options.jsonMode || options.jsonSchema) && choice.finish_reason === "length") {
              throw new UnusableOutputError("Structured response was cut off.", "truncated");
            }

            if (failures.length > 0) logFailures(failures, Date.now() - callStartedAt);
            answeredBy = model;
            return content;
          } catch (err: unknown) {
            failure = describeFailure(err, model, keyIndex, keyName);
            if (usingStrictSchema && shouldFallbackToJsonObject(failure)) {
              forceJsonObject = true;
              continue;
            }
            if (err instanceof UnusableOutputError && err.failureKind === "truncated") {
              failure.finishReason = "length";
            }
            if (failure.kind === "rate_limited") {
              const rateUsage = usageFromHeaders(
                keyIndex,
                model,
                (err as { headers?: Headers })?.headers,
                "rate_limited",
                failure.message
              );
              note(rateUsage);
              failure.rateLimitHeaders = rateLimitHeaders(rateUsage);
              const waitSeconds = rateUsage?.retryAfterSeconds ??
                Math.max(
                  rateUsage?.resetRequestsSeconds ?? 0,
                  rateUsage?.resetTokensSeconds ?? 0,
                  10
                );
              const blockedUntil = Date.now() + waitSeconds * 1000;
              const cooldownKey = orgModelCooldownKey(orgBucket, model);
              rateLimitedUntilByOrgModel[cooldownKey] = Math.max(
                rateLimitedUntilByOrgModel[cooldownKey] ?? 0,
                blockedUntil
              );
              cooledBuckets.add(orgBucket);
              failures.push(failure);
              break;
            }
            failures.push(failure);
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
              if (deadlineAt === undefined || deadlineAt - Date.now() > 400) {
                await sleep(400);
                continue;
              }
            }
            break;
          }
        }

        if (deadlineExceeded) break modelPass;
        if (failure?.kind === "rate_limited") {
          if (cooledBuckets.size >= orgBuckets.size) {
            allOrgBucketsRateLimited = true;
            break;
          }
          continue;
        }
        if (!failure) continue;
        if (failure.kind === "organization_restricted" || failure.kind === "auth") {
          quarantinedKeyNames.add(failure.keyName);
          newlyQuarantinedKeyNames.add(failure.keyName);
          continue;
        }
        if (failure.kind === "bad_request") {
          throw new GroqRequestError("Groq rejected the structured request.", failures, "provider_error");
        }
        if (failure.kind === "model_unavailable") {
          unavailableModels.set(model, Date.now() + UNAVAILABLE_TTL_MS);
          continue modelPass;
        }
        if (failure.kind === "too_large") {
          continue modelPass;
        }
        if (failure.kind === "bad_output" || failure.kind === "truncated") {
          badOutputs++;
          if (badOutputs >= 2) continue modelPass;
          maxTokens = Math.min(Math.round(maxTokens * 1.5), 7000);
        }
      }

      if (deadlineExceeded) break;
      if (allOrgBucketsRateLimited) lastRateLimitedFamily = modelFamily(model);
    }
  } catch (err) {
    logFailures(failures, Date.now() - callStartedAt);
    throw err;
  } finally {
    await recordUsage(
      [...updates.values()],
      answeredBy,
      [...newlyQuarantinedKeyNames],
      {},
      rateLimitedUntilByOrgModel
    );
  }

  logFailures(failures, Date.now() - callStartedAt);
  if (deadlineExceeded && !failures.some((failure) => failure.kind === "timeout")) {
    failures.push({
      model: models[0] ?? "unknown",
      keyIndex: 0,
      keyName: "",
      kind: "timeout",
      status: 408,
      message: "The shared request deadline expired.",
    });
  }
  throw buildFinalError(failures);
}

/**
 * Makes one minimal completion request to refresh the latest provider headers.
 * Unlike normal requests, this deliberately does not retry other keys/models.
 */
export async function probeGroqUsage(): Promise<void> {
  const keyEntries = env.groqApiKeyEntries;
  const usage = await readUsage();
  const keyIndices = availableGroqKeyIndices(keyEntries, usage.quarantinedKeys);
  if (keyEntries.length === 0 || keyIndices.length === 0) {
    throw new GroqRequestError("No healthy Groq API keys are available for a usage refresh.", [], "auth");
  }

  const model = usage.lastModel ?? env.groqModel;
  const now = Date.now();
  const keyIndex = orderKeys(keyIndices, model, (candidateModel, candidateIndex) =>
    usage.get(candidateModel, candidateIndex)
  ).find((candidateIndex) => {
    const snapshot = availability(usage.get(model, candidateIndex), now);
    const cooldownUntil = usage.rateLimitedUntil(model, keyEntries[candidateIndex].orgBucket) ?? 0;
    return (
      cooldownUntil <= now &&
      (snapshot.blockedUntil === null || snapshot.blockedUntil <= now) &&
      (snapshot.requests === null || snapshot.requests >= 1) &&
      (snapshot.tokens === null || snapshot.tokens >= 1)
    );
  });
  if (keyIndex === undefined) {
    throw new GroqAllKeysExhaustedError("Groq quota is cooling down. Try refreshing later.", []);
  }

  const keyName = keyEntries[keyIndex].name;
  const orgBucket = keyEntries[keyIndex].orgBucket;
  const updates = new Map<string, KeyUsage>();
  const quarantinedKeyNames = new Set<string>();
  const rateLimitedUntilByOrgModel: Record<string, number> = {};
  let answeredBy: string | null = null;
  try {
    const client = new Groq({ apiKey: keyEntries[keyIndex].value, maxRetries: 0, timeout: 10_000 });
    const { response } = await client.chat.completions.create({
      model,
      max_tokens: 1,
      temperature: 0,
      messages: [{ role: "user", content: "Reply with 1." }],
    }).withResponse();
    const snapshot = usageFromHeaders(keyIndex, model, response.headers, "ok");
    if (!snapshot) {
      throw new GroqRequestError("Groq did not return rate-limit headers.", [], "provider_error");
    }
    updates.set(`${model}#${keyIndex}`, snapshot);
    answeredBy = model;
  } catch (err) {
    const failure = describeFailure(err, model, keyIndex, keyName);
    const headers = (err as { headers?: Headers })?.headers;
    if (failure.kind === "rate_limited") {
      const snapshot = usageFromHeaders(keyIndex, model, headers, "rate_limited", failure.message);
      if (snapshot) updates.set(`${model}#${keyIndex}`, snapshot);
      failure.rateLimitHeaders = rateLimitHeaders(snapshot);
      const waitSeconds = snapshot?.retryAfterSeconds ??
        Math.max(snapshot?.resetRequestsSeconds ?? 0, snapshot?.resetTokensSeconds ?? 0, 10);
      const cooldownKey = orgModelCooldownKey(orgBucket, model);
      rateLimitedUntilByOrgModel[cooldownKey] = Date.now() + waitSeconds * 1000;
    } else if (failure.kind === "auth" || failure.kind === "organization_restricted") {
      quarantinedKeyNames.add(keyName);
    }
    throw new GroqRequestError("Could not refresh Groq usage status.", [failure], failure.kind);
  } finally {
    await recordUsage(
      [...updates.values()],
      answeredBy,
      [...quarantinedKeyNames],
      {},
      rateLimitedUntilByOrgModel,
      true
    );
  }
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
    throw new GroqRequestError(
      "Groq returned invalid JSON for a structured request.",
      [],
      "truncated"
    );
  }
}
