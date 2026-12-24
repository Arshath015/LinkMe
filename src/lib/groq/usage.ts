import "server-only";
import { BlobError, BlobPreconditionFailedError, get, put } from "@vercel/blob";
import { invalidateJsonReadCache, readJson, writeJson } from "@/lib/store";
import { retryTransientStoreOperation } from "@/lib/store/retry";
import { env } from "@/lib/env.server";

/**
 * Persisted snapshot of the rate-limit headers Groq returns for each of our
 * rotating API keys. It serves two purposes:
 *   1. the Groq client uses the newest per-key snapshot within each configured
 *      organization bucket while selecting a key for a model, and
 *   2. the UI displays that same provider-reported quota snapshot.
 *
 * Groq's limits are shared by organization and model. Header snapshots are
 * stored per (model, key) pair, while cooldowns are stored per
 * (organization bucket, model) pair.
 *
 * This has to be persisted (not just an in-memory module variable) because
 * Vercel runs each API route as a separate serverless function - they don't
 * share memory, so a call recorded in one is invisible to the others.
 */
export interface KeyUsage {
  keyIndex: number;
  model: string;
  status: "ok" | "rate_limited";
  limitRequests: number | null;
  remainingRequests: number | null;
  /** Seconds (from updatedAt) until the request bucket is full again. */
  resetRequestsSeconds: number | null;
  limitTokens: number | null;
  remainingTokens: number | null;
  /** Seconds (from updatedAt) until the token bucket is full again. */
  resetTokensSeconds: number | null;
  /** On a 429: seconds (from updatedAt) Groq told us to wait before retrying. */
  retryAfterSeconds: number | null;
  /** On a 429: which limit Groq says was hit (e.g. "tokens per day (TPD)"). */
  reason?: string | null;
  updatedAt: number;
  rpdResetAt?: string | null;
  tpmResetAt?: string | null;
}

function persistenceDisabledForTests(): boolean {
  return (
    !testPersistenceAdapter &&
    process.env.NODE_ENV === "test" &&
    process.env.GROQ_USAGE_PERSIST === "false"
  );
}

interface UsageFile {
  version: 2;
  /** The model that most recently answered successfully. */
  lastModel: string | null;
  entries: Record<string, KeyUsage>;
  quarantinedKeys?: Record<string, number>;
  rateLimitedUntilByModel?: Record<string, number>;
  rateLimitedUntilByOrgModel?: Record<string, number>;
}

const USAGE_KEY = "groq/usage.json";
const KEY_QUARANTINE_MS = 24 * 60 * 60 * 1000;
const VERCEL_STORAGE_WARNING =
  "Persistent Groq usage storage is unavailable. Configure DATABASE_URL or BLOB_READ_WRITE_TOKEN in Vercel.";
const USAGE_PERSIST_INTERVAL_MS = 60_000;

export interface UsagePersistenceAdapter {
  read(): Promise<unknown | null>;
  write(value: unknown): Promise<void>;
}

let testPersistenceAdapter: UsagePersistenceAdapter | null = null;

export function setUsagePersistenceAdapterForTesting(adapter: UsagePersistenceAdapter | null): void {
  testPersistenceAdapter = adapter;
}

function entryKey(model: string, keyIndex: number): string {
  return `${model}#${keyIndex}`;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function nullableNumber(value: unknown): number | null {
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function validIsoTimestamp(value: unknown): value is string {
  return typeof value === "string" && Number.isFinite(Date.parse(value));
}

function resetTimestamp(updatedAt: number, resetSeconds: number | null): string | null {
  if (resetSeconds === null) return null;
  const timestamp = updatedAt + resetSeconds * 1000;
  const date = new Date(timestamp);
  return Number.isFinite(date.getTime()) ? date.toISOString() : null;
}

function normalizeKeyUsage(entry: KeyUsage): KeyUsage {
  return {
    ...entry,
    rpdResetAt: validIsoTimestamp(entry.rpdResetAt)
      ? entry.rpdResetAt
      : resetTimestamp(entry.updatedAt, entry.resetRequestsSeconds),
    tpmResetAt: validIsoTimestamp(entry.tpmResetAt)
      ? entry.tpmResetAt
      : resetTimestamp(entry.updatedAt, entry.resetTokensSeconds),
  };
}

function validQuarantinedKeys(value: unknown): Record<string, number> {
  if (!isRecord(value)) return {};
  const valid: Record<string, number> = {};
  for (const [name, until] of Object.entries(value)) {
    if (/^GROQ_API_KEY_0*[1-9]\d*$/.test(name) && typeof until === "number" && Number.isFinite(until)) {
      valid[name] = until;
    }
  }
  return valid;
}

function activeQuarantinedKeys(
  value: Record<string, number>,
  now = Date.now()
): Record<string, number> {
  return Object.fromEntries(Object.entries(value).filter(([, until]) => until > now));
}

function validModelCooldowns(value: unknown, now = Date.now()): Record<string, number> {
  if (!isRecord(value)) return {};
  const valid: Record<string, number> = {};
  for (const [model, until] of Object.entries(value)) {
    if (
      /^[\w.-]+\/[\w.-]+$/.test(model) &&
      typeof until === "number" &&
      Number.isFinite(until) &&
      until > now
    ) {
      valid[model] = until;
    }
  }
  return valid;
}

export function orgModelCooldownKey(orgBucket: string, model: string): string {
  return `${orgBucket}#${model}`;
}

function validOrgModelCooldowns(value: unknown, now = Date.now()): Record<string, number> {
  if (!isRecord(value)) return {};
  const valid: Record<string, number> = {};
  for (const [key, until] of Object.entries(value)) {
    const separator = key.indexOf("#");
    const orgBucket = key.slice(0, separator);
    const model = key.slice(separator + 1);
    if (
      separator > 0 &&
      /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(orgBucket) &&
      /^[\w.-]+\/[\w.-]+$/.test(model) &&
      typeof until === "number" &&
      Number.isFinite(until) &&
      until > now
    ) {
      valid[key] = until;
    }
  }
  return valid;
}

function isKeyUsage(value: unknown): value is KeyUsage {
  if (!isRecord(value)) return false;
  return (
    Number.isInteger(value.keyIndex) &&
    typeof value.model === "string" &&
    (value.status === "ok" || value.status === "rate_limited") &&
    nullableNumber(value.limitRequests) === value.limitRequests &&
    nullableNumber(value.remainingRequests) === value.remainingRequests &&
    nullableNumber(value.resetRequestsSeconds) === value.resetRequestsSeconds &&
    nullableNumber(value.limitTokens) === value.limitTokens &&
    nullableNumber(value.remainingTokens) === value.remainingTokens &&
    nullableNumber(value.resetTokensSeconds) === value.resetTokensSeconds &&
    nullableNumber(value.retryAfterSeconds) === value.retryAfterSeconds &&
    typeof value.updatedAt === "number" &&
    (value.rpdResetAt === undefined || value.rpdResetAt === null || typeof value.rpdResetAt === "string") &&
    (value.tpmResetAt === undefined || value.tpmResetAt === null || typeof value.tpmResetAt === "string") &&
    (value.reason === undefined || value.reason === null || typeof value.reason === "string")
  );
}

function isUsageFile(value: unknown): value is UsageFile {
  if (!isRecord(value) || value.version !== 2 || !isRecord(value.entries)) return false;
  if (value.lastModel !== null && typeof value.lastModel !== "string") return false;
  if ("rateLimitedUntilByModel" in value && !isRecord(value.rateLimitedUntilByModel)) return false;
  if ("rateLimitedUntilByOrgModel" in value && !isRecord(value.rateLimitedUntilByOrgModel)) return false;
  return Object.values(value.entries).every(isKeyUsage);
}

export function parseUsageFile(
  raw: unknown,
  defaultModel: string
): { file: UsageFile; migrated: boolean } {
  if (isUsageFile(raw)) {
    const entries = Object.fromEntries(
      Object.entries(raw.entries).map(([key, entry]) => [key, normalizeKeyUsage(entry)])
    );
    const hasMissingResetTimes = Object.entries(raw.entries).some(
      ([key, entry]) => entry.rpdResetAt !== entries[key]?.rpdResetAt || entry.tpmResetAt !== entries[key]?.tpmResetAt
    );
    return {
      file: {
        ...raw,
        entries,
        quarantinedKeys: validQuarantinedKeys(raw.quarantinedKeys),
        rateLimitedUntilByModel: validModelCooldowns(raw.rateLimitedUntilByModel),
        rateLimitedUntilByOrgModel: validOrgModelCooldowns(raw.rateLimitedUntilByOrgModel),
      },
      migrated: hasMissingResetTimes,
    };
  }
  if (!isRecord(raw) || "version" in raw) {
    return {
      file: {
        version: 2,
        lastModel: null,
        entries: {},
        quarantinedKeys: {},
        rateLimitedUntilByModel: {},
        rateLimitedUntilByOrgModel: {},
      },
      migrated: false,
    };
  }

  const entries: Record<string, KeyUsage> = {};
  for (const [legacyIndex, value] of Object.entries(raw)) {
    if (!/^\d+$/.test(legacyIndex) || !isRecord(value)) continue;
    const keyIndex =
      typeof value.keyIndex === "number" && Number.isInteger(value.keyIndex)
        ? value.keyIndex
        : Number(legacyIndex);
    const status = value.status;
    const model = typeof value.model === "string" ? value.model : defaultModel;
    const updatedAt = nullableNumber(value.updatedAt);
    if (
      !Number.isInteger(keyIndex) ||
      (status !== "ok" && status !== "rate_limited") ||
      updatedAt === null
    ) {
      continue;
    }

    const entry: KeyUsage = {
      keyIndex,
      model,
      status,
      limitRequests: nullableNumber(value.limitRequests),
      remainingRequests: nullableNumber(value.remainingRequests),
      resetRequestsSeconds: nullableNumber(value.resetRequestsSeconds),
      limitTokens: nullableNumber(value.limitTokens),
      remainingTokens: nullableNumber(value.remainingTokens),
      resetTokensSeconds: nullableNumber(value.resetTokensSeconds),
      retryAfterSeconds: nullableNumber(value.retryAfterSeconds),
      reason: typeof value.reason === "string" ? value.reason : null,
      updatedAt,
    };
    if (
      entry.limitRequests === null &&
      entry.limitTokens === null &&
      entry.retryAfterSeconds === null
    ) {
      continue;
    }
    entries[entryKey(model, keyIndex)] = normalizeKeyUsage(entry);
  }

  const latest = Object.values(entries).sort((a, b) => b.updatedAt - a.updatedAt)[0];
  return {
    file: {
      version: 2,
      lastModel: latest?.model ?? null,
      entries,
      quarantinedKeys: {},
      rateLimitedUntilByModel: {},
      rateLimitedUntilByOrgModel: {},
    },
    migrated: Object.keys(entries).length > 0,
  };
}

function num(headers: Headers | undefined, name: string): number | null {
  const v = headers?.get(name);
  if (!v) return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

function retryAfterSeconds(headers: Headers | undefined): number | null {
  const value = headers?.get("retry-after");
  if (!value) return null;
  const seconds = Number(value);
  if (Number.isFinite(seconds) && seconds >= 0) return seconds;
  const retryAt = Date.parse(value);
  return Number.isFinite(retryAt) ? Math.max(0, (retryAt - Date.now()) / 1000) : null;
}

/** Groq returns durations like "7.66s", "577ms", "2m59.56s", "1h2m3s" - not a timestamp. */
function parseDurationSeconds(headers: Headers | undefined, name: string): number | null {
  return parseGroqDurationSeconds(headers?.get(name));
}

export function parseGroqDurationSeconds(value: string | null | undefined): number | null {
  const v = value?.trim();
  if (!v) return null;
  const match = v.match(/^(?:(\d+)d)?(?:(\d+)h)?(?:(\d+)m(?!s))?(?:(\d+(?:\.\d+)?)s)?(?:(\d+(?:\.\d+)?)ms)?$/);
  if (!match) return null;
  const [, d, h, m, s, ms] = match;
  return (Number(d) || 0) * 86_400 + (Number(h) || 0) * 3600 +
    (Number(m) || 0) * 60 + (Number(s) || 0) + (Number(ms) || 0) / 1000;
}

export function resetAtFromDuration(capturedAt: number, duration: string | null | undefined): string | null {
  if (!Number.isFinite(capturedAt)) return null;
  return resetTimestamp(capturedAt, parseGroqDurationSeconds(duration));
}

/** Pulls the limit type out of Groq's 429 text, e.g. "tokens per day (TPD)". */
export function limitReason(message?: string): string | null {
  if (!message) return null;
  const m = message.match(/(tokens|requests) per (day|minute|hour|second)(?: \((\w+)\))?/i);
  return m ? m[0] : message.slice(0, 120);
}

/**
 * Builds a usage entry from a Groq response's headers. Returns null when the
 * response carried no rate-limit information at all (e.g. a 404 for a model
 * that no longer exists), so such a response never wipes out good data.
 */
export function usageFromHeaders(
  keyIndex: number,
  model: string,
  headers: Headers | undefined,
  status: KeyUsage["status"],
  message?: string
): KeyUsage | null {
  const updatedAt = Date.now();
  const resetRequestsSeconds = parseDurationSeconds(headers, "x-ratelimit-reset-requests");
  const resetTokensSeconds = parseDurationSeconds(headers, "x-ratelimit-reset-tokens");
  const entry: KeyUsage = {
    keyIndex,
    model,
    status,
    limitRequests: num(headers, "x-ratelimit-limit-requests"),
    remainingRequests: num(headers, "x-ratelimit-remaining-requests"),
    resetRequestsSeconds,
    limitTokens: num(headers, "x-ratelimit-limit-tokens"),
    remainingTokens: num(headers, "x-ratelimit-remaining-tokens"),
    resetTokensSeconds,
    retryAfterSeconds: retryAfterSeconds(headers),
    reason: status === "rate_limited" ? limitReason(message) : null,
    updatedAt,
    rpdResetAt: resetTimestamp(updatedAt, resetRequestsSeconds),
    tpmResetAt: resetTimestamp(updatedAt, resetTokensSeconds),
  };
  const hasData = entry.limitRequests !== null || entry.limitTokens !== null || entry.retryAfterSeconds !== null;
  if (!hasData && status === "ok") return null;
  return entry;
}

/**
 * Groq's limits are token buckets that refill continuously: the "reset"
 * header is the time until the bucket is completely full again. So the amount
 * available right now is the recorded remainder plus whatever has refilled
 * since we last heard from that key.
 */
function refilled(limit: number | null, remaining: number | null, resetSeconds: number | null, elapsedSeconds: number) {
  if (limit === null || remaining === null) return null;
  if (resetSeconds === null) return remaining;
  if (resetSeconds <= 0 || elapsedSeconds >= resetSeconds) return limit;
  return Math.min(limit, remaining + (limit - remaining) * (elapsedSeconds / resetSeconds));
}

export interface KeyAvailability {
  /** Requests available right now, or null if we have never heard from this key. */
  requests: number | null;
  /** Tokens (per-minute bucket) available right now, or null if unknown. */
  tokens: number | null;
  /** If the key is known to be rate-limited, when (epoch ms) it frees up. */
  blockedUntil: number | null;
}

export function latestUsageForModel(entries: Array<KeyUsage | undefined>): KeyUsage | undefined {
  return entries.reduce<KeyUsage | undefined>(
    (latest, entry) => (entry && (!latest || entry.updatedAt > latest.updatedAt) ? entry : latest),
    undefined
  );
}

export function availability(entry: KeyUsage | undefined, now: number): KeyAvailability {
  if (!entry) return { requests: null, tokens: null, blockedUntil: null };
  const elapsed = Math.max(0, (now - entry.updatedAt) / 1000);
  const requests = refilled(entry.limitRequests, entry.remainingRequests, entry.resetRequestsSeconds, elapsed);
  const tokens = refilled(entry.limitTokens, entry.remainingTokens, entry.resetTokensSeconds, elapsed);

  let blockedUntil: number | null = null;
  if (entry.status === "rate_limited") {
    // Trust Groq's retry-after; fall back to a short cool-off if it sent none.
    const until = entry.updatedAt + (entry.retryAfterSeconds ?? 10) * 1000;
    if (until > now) blockedUntil = until;
  }
  return { requests, tokens, blockedUntil };
}

export interface UsageSnapshot {
  lastModel: string | null;
  persistenceWarning: string | null;
  quarantinedKeys: ReadonlySet<string>;
  get(model: string, keyIndex: number): KeyUsage | undefined;
  rateLimitedUntil(model: string, orgBucket?: string): number | undefined;
}

/** What this server instance has seen most recently. */
const seenHere = new Map<string, KeyUsage>();
const quarantinedHere = new Map<string, number>();
const rateLimitedModelsHere = new Map<string, number>();
const rateLimitedOrgModelsHere = new Map<string, number>();
let lastModelHere: string | null = null;
let writePersistenceWarningHere: string | null = null;
let lastPersistedAt = 0;

function mergeSeenHere(file: UsageFile): UsageFile {
  for (const [key, mine] of seenHere) {
    const stored = file.entries[key];
    if (!stored || stored.updatedAt < mine.updatedAt) file.entries[key] = mine;
  }
  if (lastModelHere) file.lastModel = lastModelHere;
  const quarantinedKeys = activeQuarantinedKeys(file.quarantinedKeys ?? {});
  const now = Date.now();
  for (const [name, until] of quarantinedHere) {
    if (until <= now) {
      quarantinedHere.delete(name);
      continue;
    }
    quarantinedKeys[name] = Math.max(quarantinedKeys[name] ?? 0, until);
  }
  file.quarantinedKeys = quarantinedKeys;
  const rateLimitedUntilByModel = validModelCooldowns(file.rateLimitedUntilByModel);
  for (const [model, until] of rateLimitedModelsHere) {
    if (until <= now) {
      rateLimitedModelsHere.delete(model);
      continue;
    }
    rateLimitedUntilByModel[model] = Math.max(rateLimitedUntilByModel[model] ?? 0, until);
  }
  file.rateLimitedUntilByModel = rateLimitedUntilByModel;
  const rateLimitedUntilByOrgModel = validOrgModelCooldowns(file.rateLimitedUntilByOrgModel);
  for (const [key, until] of rateLimitedOrgModelsHere) {
    if (until <= now) {
      rateLimitedOrgModelsHere.delete(key);
      continue;
    }
    rateLimitedUntilByOrgModel[key] = Math.max(rateLimitedUntilByOrgModel[key] ?? 0, until);
  }
  file.rateLimitedUntilByOrgModel = rateLimitedUntilByOrgModel;
  return file;
}

function mergeUsageFiles(current: UsageFile, incoming: UsageFile): UsageFile {
  const entries = { ...current.entries };
  for (const [key, next] of Object.entries(incoming.entries)) {
    const previous = entries[key];
    if (!previous || next.updatedAt >= previous.updatedAt) entries[key] = next;
  }
  const modelUpdatedAt = (file: UsageFile, model: string | null) =>
    model
      ? Math.max(0, ...Object.values(file.entries).filter((entry) => entry.model === model).map((entry) => entry.updatedAt))
      : 0;
  const lastModel =
    modelUpdatedAt(current, current.lastModel) > modelUpdatedAt(incoming, incoming.lastModel)
      ? current.lastModel
      : (incoming.lastModel ?? current.lastModel);
  const quarantinedKeys = activeQuarantinedKeys(current.quarantinedKeys ?? {});
  for (const [name, until] of Object.entries(activeQuarantinedKeys(incoming.quarantinedKeys ?? {}))) {
    quarantinedKeys[name] = Math.max(quarantinedKeys[name] ?? 0, until);
  }
  const rateLimitedUntilByModel = validModelCooldowns(current.rateLimitedUntilByModel);
  for (const [model, until] of Object.entries(validModelCooldowns(incoming.rateLimitedUntilByModel))) {
    rateLimitedUntilByModel[model] = Math.max(rateLimitedUntilByModel[model] ?? 0, until);
  }
  const rateLimitedUntilByOrgModel = validOrgModelCooldowns(current.rateLimitedUntilByOrgModel);
  for (const [key, until] of Object.entries(validOrgModelCooldowns(incoming.rateLimitedUntilByOrgModel))) {
    rateLimitedUntilByOrgModel[key] = Math.max(rateLimitedUntilByOrgModel[key] ?? 0, until);
  }
  return { version: 2, lastModel, entries, quarantinedKeys, rateLimitedUntilByModel, rateLimitedUntilByOrgModel };
}

async function readFile(): Promise<{ file: UsageFile; migrated: boolean }> {
  if (testPersistenceAdapter) {
    return parseUsageFile(await testPersistenceAdapter.read(), env.groqModel);
  }
  if (process.env.VERCEL && !env.blobToken && !process.env.DATABASE_URL) {
    throw new Error(VERCEL_STORAGE_WARNING);
  }
  return parseUsageFile(await readJson<unknown>(USAGE_KEY), env.groqModel);
}

async function writeUsageFile(file: UsageFile): Promise<void> {
  if (testPersistenceAdapter) {
    await testPersistenceAdapter.write(file);
    return;
  }
  if (process.env.DATABASE_URL) {
    const stored = await readJson<unknown>(USAGE_KEY);
    const next = mergeUsageFiles(parseUsageFile(stored, env.groqModel).file, file);
    await writeJson(USAGE_KEY, next);
    return;
  }
  if (!env.blobToken) {
    await writeJson(USAGE_KEY, file);
    return;
  }

  for (let attempt = 0; attempt < 5; attempt++) {
    const currentBlob = await retryTransientStoreOperation(() => get(USAGE_KEY, {
      access: "private",
      token: env.blobToken,
      useCache: false,
    }));
    const currentRaw: unknown = currentBlob?.statusCode === 200
      ? await new Response(currentBlob.stream).json()
      : null;
    const current = parseUsageFile(currentRaw, env.groqModel).file;
    const next = mergeUsageFiles(current, file);

    try {
      await retryTransientStoreOperation(() => put(USAGE_KEY, JSON.stringify(next), {
        access: "private",
        token: env.blobToken,
        addRandomSuffix: false,
        allowOverwrite: currentBlob !== null,
        contentType: "application/json",
        ...(currentBlob?.statusCode === 200 ? { ifMatch: currentBlob.blob.etag } : {}),
      }));
      invalidateJsonReadCache(USAGE_KEY);
      return;
    } catch (error) {
      const shouldRetry =
        error instanceof BlobPreconditionFailedError || (currentBlob === null && error instanceof BlobError);
      if (!shouldRetry || attempt === 4) throw error;
    }
  }
}

let writeQueue: Promise<void> = Promise.resolve();

export function resetUsageStateForTesting(): void {
  seenHere.clear();
  quarantinedHere.clear();
  rateLimitedModelsHere.clear();
  rateLimitedOrgModelsHere.clear();
  lastModelHere = null;
  writePersistenceWarningHere = null;
  lastPersistedAt = 0;
  writeQueue = Promise.resolve();
}

function persistUsageFile(file: UsageFile): Promise<void> {
  const write = writeQueue.then(() => writeUsageFile(file));
  writeQueue = write.catch(() => undefined);
  return write;
}

export async function readUsage(): Promise<UsageSnapshot> {
  let file: UsageFile = {
    version: 2,
    lastModel: null,
    entries: {},
    quarantinedKeys: {},
    rateLimitedUntilByModel: {},
    rateLimitedUntilByOrgModel: {},
  };
  const persistenceDisabled = persistenceDisabledForTests();
  let persistenceWarning = persistenceDisabled
    ? null
    : process.env.VERCEL && !env.blobToken && !process.env.DATABASE_URL
      ? VERCEL_STORAGE_WARNING
    : writePersistenceWarningHere;
  if (!persistenceWarning && !persistenceDisabled) {
    try {
      const read = await readFile();
      file = read.file;
      if (read.migrated) {
        try {
          await persistUsageFile(mergeSeenHere(file));
          writePersistenceWarningHere = null;
        } catch {
          writePersistenceWarningHere = "Legacy Groq usage was loaded but could not be saved in the new format.";
          persistenceWarning = writePersistenceWarningHere;
          console.error("[groq] Could not persist the migrated usage snapshot.");
        }
      }
    } catch {
      persistenceWarning = "Could not read the persisted Groq usage snapshot.";
      console.error("[groq] Could not read the persisted usage snapshot.");
    }
  }
  file = mergeSeenHere(file);
  return {
    lastModel: file.lastModel,
    persistenceWarning,
    quarantinedKeys: new Set(Object.keys(activeQuarantinedKeys(file.quarantinedKeys ?? {}))),
    get: (model, keyIndex) => file.entries[entryKey(model, keyIndex)],
    rateLimitedUntil: (model, orgBucket) => {
      const orgCooldowns = validOrgModelCooldowns(file.rateLimitedUntilByOrgModel);
      const modelCooldowns = orgBucket
        ? [orgCooldowns[orgModelCooldownKey(orgBucket, model)]]
        : Object.entries(orgCooldowns)
            .filter(([key]) => key.endsWith(`#${model}`))
            .map(([, until]) => until);
      const until = Math.max(file.rateLimitedUntilByModel?.[model] ?? 0, ...modelCooldowns.filter(
        (value): value is number => typeof value === "number"
      ));
      return until > 0 ? until : undefined;
    },
  };
}

/**
 * Best-effort read-merge-write of everything learned during one Groq call.
 * Concurrent writes can race and drop an update, but this is a low-traffic
 * personal tool and a stale entry self-heals on the next call for that key.
 */
export async function recordUsage(
  updates: KeyUsage[],
  lastModel: string | null,
  quarantinedKeyNames: string[] = [],
  rateLimitedUntilByModel: Record<string, number> = {},
  rateLimitedUntilByOrgModel: Record<string, number> = {},
  forcePersist = false
): Promise<void> {
  if (
    updates.length === 0 &&
    !lastModel &&
    quarantinedKeyNames.length === 0 &&
    Object.keys(rateLimitedUntilByModel).length === 0 &&
    Object.keys(rateLimitedUntilByOrgModel).length === 0
  ) return;
  for (const u of updates) seenHere.set(entryKey(u.model, u.keyIndex), u);
  if (lastModel) lastModelHere = lastModel;
  const until = Date.now() + KEY_QUARANTINE_MS;
  for (const name of quarantinedKeyNames) {
    if (/^GROQ_API_KEY_0*[1-9]\d*$/.test(name)) quarantinedHere.set(name, until);
  }
  for (const [model, blockedUntil] of Object.entries(validModelCooldowns(rateLimitedUntilByModel))) {
    rateLimitedModelsHere.set(
      model,
      Math.max(rateLimitedModelsHere.get(model) ?? 0, blockedUntil)
    );
  }
  for (const [key, blockedUntil] of Object.entries(validOrgModelCooldowns(rateLimitedUntilByOrgModel))) {
    rateLimitedOrgModelsHere.set(
      key,
      Math.max(rateLimitedOrgModelsHere.get(key) ?? 0, blockedUntil)
    );
  }
  // Saves storage operations on hosts with a small monthly quota.
  if (persistenceDisabledForTests()) return;
  if (process.env.VERCEL && !env.blobToken && !process.env.DATABASE_URL) {
    writePersistenceWarningHere = VERCEL_STORAGE_WARNING;
    console.error(`[groq] Usage was not persisted. ${VERCEL_STORAGE_WARNING}`);
    return;
  }
  const shouldPersist =
    forcePersist ||
    quarantinedKeyNames.length > 0 ||
    Date.now() - lastPersistedAt >= USAGE_PERSIST_INTERVAL_MS;
  if (!shouldPersist) return;
  try {
    const { file } = await readFile();
    await persistUsageFile(mergeSeenHere(file));
    lastPersistedAt = Date.now();
    writePersistenceWarningHere = null;
  } catch {
    writePersistenceWarningHere = "Could not persist the latest Groq usage snapshot.";
    console.error("[groq] Could not persist the latest usage snapshot.");
  }
}
