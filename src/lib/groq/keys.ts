export interface GroqApiKeyEntry {
  name: string;
  value: string;
  orgBucket: string;
  orgBucketConfigured: boolean;
}

export const DEFAULT_GROQ_ORG_BUCKET = "unassigned";

function collectOrgBuckets(environment: Record<string, string | undefined>): Map<number, string> {
  const raw = environment.GROQ_KEY_ORG_BUCKETS?.trim();
  if (!raw) return new Map();

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw new Error("GROQ_KEY_ORG_BUCKETS must be a JSON object mapping key-slot indices to bucket labels.");
  }
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("GROQ_KEY_ORG_BUCKETS must be a JSON object mapping key-slot indices to bucket labels.");
  }

  const buckets = new Map<number, string>();
  for (const [slot, value] of Object.entries(parsed)) {
    const index = Number(slot);
    if (
      !/^[1-9]\d*$/.test(slot) ||
      !Number.isSafeInteger(index) ||
      typeof value !== "string" ||
      !/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(value) ||
      value === DEFAULT_GROQ_ORG_BUCKET
    ) {
      throw new Error("GROQ_KEY_ORG_BUCKETS contains an invalid key-slot mapping.");
    }
    buckets.set(index, value);
  }
  return buckets;
}

export function availableGroqKeyIndices(
  entries: GroqApiKeyEntry[],
  quarantinedNames: ReadonlySet<string>
): number[] {
  return entries.flatMap(({ name }, index) => (quarantinedNames.has(name) ? [] : [index]));
}

export function collectGroqKeyEntries(
  environment: Record<string, string | undefined>
): GroqApiKeyEntry[] {
  const orgBuckets = collectOrgBuckets(environment);
  return Object.keys(environment)
    .map((name) => {
      const match = /^GROQ_API_KEY_(\d+)$/.exec(name);
      return match ? { name, index: Number(match[1]) } : null;
    })
    .filter((entry): entry is { name: string; index: number } => entry !== null && entry.index > 0)
    .sort((a, b) => a.index - b.index)
    .flatMap(({ name }) => {
      const value = environment[name]?.trim();
      const index = Number(name.slice("GROQ_API_KEY_".length));
      return value
        ? [{
            name,
            value,
            orgBucket: orgBuckets.get(index) ?? DEFAULT_GROQ_ORG_BUCKET,
            orgBucketConfigured: orgBuckets.has(index),
          }]
        : [];
    });
}

export function collectGroqKeys(environment: Record<string, string | undefined>): string[] {
  return collectGroqKeyEntries(environment).map(({ value }) => value);
}
