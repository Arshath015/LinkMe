export interface GroqApiKeyEntry {
  name: string;
  value: string;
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
  return Object.keys(environment)
    .map((name) => {
      const match = /^GROQ_API_KEY_(\d+)$/.exec(name);
      return match ? { name, index: Number(match[1]) } : null;
    })
    .filter((entry): entry is { name: string; index: number } => entry !== null && entry.index > 0)
    .sort((a, b) => a.index - b.index)
    .flatMap(({ name }) => {
      const value = environment[name]?.trim();
      return value ? [{ name, value }] : [];
    });
}

export function collectGroqKeys(environment: Record<string, string | undefined>): string[] {
  return collectGroqKeyEntries(environment).map(({ value }) => value);
}
