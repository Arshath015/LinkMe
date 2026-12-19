import "server-only";
import { createHash } from "node:crypto";
import { deleteStoredFile, createJsonIfAbsent, readJson } from "@/lib/store";

const COOLDOWN_MS = 30_000;
const COOLDOWN_DIRECTORY = "groq/usage-refresh-cooldowns";

interface CooldownRecord {
  createdAt: number;
}

interface CooldownStore {
  read(key: string): Promise<unknown | null>;
  create(key: string, value: CooldownRecord): Promise<void>;
  delete(key: string): Promise<void>;
}

const persistentStore: CooldownStore = {
  read: readJson,
  create: createJsonIfAbsent,
  delete: deleteStoredFile,
};

let testStore: CooldownStore | null = null;

export function setUsageRefreshCooldownStoreForTesting(store: CooldownStore | null): void {
  testStore = store;
}

function cooldownPath(accountId: string, bucket: number): string {
  const accountHash = createHash("sha256").update(accountId).digest("hex");
  return `${COOLDOWN_DIRECTORY}/${accountHash}/${bucket}.json`;
}

function isActiveCooldown(value: unknown, now: number): boolean {
  if (value === null) return false;
  if (
    typeof value !== "object" ||
    value === null ||
    !("createdAt" in value) ||
    typeof value.createdAt !== "number" ||
    !Number.isFinite(value.createdAt)
  ) {
    return true;
  }
  return now < value.createdAt + COOLDOWN_MS;
}

export async function claimUsageRefreshCooldown(
  accountId: string,
  now = Date.now()
): Promise<boolean> {
  const store = testStore ?? persistentStore;
  const bucket = Math.floor(now / COOLDOWN_MS);
  const currentPath = cooldownPath(accountId, bucket);
  const previousPath = cooldownPath(accountId, bucket - 1);
  const [current, previous] = await Promise.all([
    store.read(currentPath),
    store.read(previousPath),
  ]);
  if (isActiveCooldown(current, now) || isActiveCooldown(previous, now)) return false;

  try {
    await store.create(currentPath, { createdAt: now });
  } catch (error) {
    const racedRecord = await store.read(currentPath);
    if (racedRecord !== null) return false;
    throw error;
  }

  await store.delete(cooldownPath(accountId, bucket - 2));
  return true;
}
