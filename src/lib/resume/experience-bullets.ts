const COMPARISON_STOP_WORDS = new Set(["and", "are", "for", "from", "into", "the", "with"]);

function comparisonTokens(value: string): Set<string> {
  return new Set(
    value
      .toLowerCase()
      .normalize("NFKC")
      .match(/[\p{L}\p{N}+#.]+/gu)
      ?.filter((word) => word.length > 2 && !COMPARISON_STOP_WORDS.has(word)) ?? []
  );
}

export function experienceBulletNumericDetails(value: string): string[] {
  return value.match(/(?:[$€£]\s*)?\b\d[\d,.]*(?:\s?%|\s?(?:x|k|m|b|million|billion))?\b/gi) ?? [];
}

export function areNearDuplicateExperienceBullets(first: string, second: string): boolean {
  const firstNumbers = experienceBulletNumericDetails(first).map((value) => value.toLowerCase());
  const secondNumbers = experienceBulletNumericDetails(second).map((value) => value.toLowerCase());
  if (JSON.stringify(firstNumbers) !== JSON.stringify(secondNumbers)) return false;

  const a = comparisonTokens(first);
  const b = comparisonTokens(second);
  if (Math.min(a.size, b.size) < 3) return false;
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared >= 3 && shared / Math.min(a.size, b.size) >= 0.8;
}
