const COMPARISON_STOP_WORDS = new Set(["and", "are", "for", "from", "into", "the", "with"]);

function comparisonStem(word: string, numberWords: Record<string, string>): string {
  const mapped = numberWords[word] ?? word;
  if (mapped === "classification") return "classify";
  if (mapped.length > 6 && mapped.endsWith("ies")) return `${mapped.slice(0, -3)}y`;
  if (mapped.length > 6 && mapped.endsWith("ing")) {
    const base = mapped.slice(0, -3);
    if (base === "rout") return "route";
    if (base.endsWith("at")) return `${base}e`;
    return base.length > 2 && base.at(-1) === base.at(-2) ? base.slice(0, -1) : base;
  }
  if (mapped.length > 5 && mapped.endsWith("ed")) {
    const base = mapped.slice(0, -2);
    if (base.endsWith("at")) return `${base}e`;
    return base.length > 2 && base.at(-1) === base.at(-2) ? base.slice(0, -1) : base;
  }
  if (mapped.length > 4 && mapped.endsWith("s") && !mapped.endsWith("ss")) return mapped.slice(0, -1);
  return mapped;
}

function comparisonTokens(value: string): Set<string> {
  const numberWords: Record<string, string> = {
    zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5",
    six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  };
  const tokens = value.toLowerCase().normalize("NFKC").match(/[\p{L}\p{N}+#.]+/gu) ?? [];
  return new Set(
    tokens
      .filter((word) => !COMPARISON_STOP_WORDS.has(word))
      .map((word) => comparisonStem(word, numberWords))
      .filter((word) => word.length > 2 || /^\d+$/.test(word))
  );
}

export function experienceBulletNumericDetails(value: string): string[] {
  const numeric = value.match(/(?:[$€£]\s*)?\b\d[\d,.]*(?:\s?%|\s?(?:x|k|m|b|million|billion))?\b/gi) ?? [];
  const numberWords: Record<string, string> = {
    zero: "0", one: "1", two: "2", three: "3", four: "4", five: "5",
    six: "6", seven: "7", eight: "8", nine: "9", ten: "10",
  };
  const spelled = value.match(/\b(?:zero|one|two|three|four|five|six|seven|eight|nine|ten)\b/gi) ?? [];
  return [...numeric, ...spelled.map((word) => numberWords[word.toLowerCase()])];
}

export function areNearDuplicateExperienceBullets(first: string, second: string): boolean {
  const firstNumbers = experienceBulletNumericDetails(first).map((value) => value.toLowerCase()).sort();
  const secondNumbers = experienceBulletNumericDetails(second).map((value) => value.toLowerCase()).sort();
  if (JSON.stringify(firstNumbers) !== JSON.stringify(secondNumbers)) return false;

  const a = comparisonTokens(first);
  const b = comparisonTokens(second);
  if (Math.min(a.size, b.size) < 3) return false;
  const shared = [...a].filter((word) => b.has(word)).length;
  return shared >= 3 && shared / Math.min(a.size, b.size) >= 0.8;
}

export function isExperienceBulletCoveredByProject(bullet: string, projectText: string): boolean {
  const bulletNumbers = experienceBulletNumericDetails(bullet).map((value) => value.toLowerCase());
  const projectNumbers = new Set(experienceBulletNumericDetails(projectText).map((value) => value.toLowerCase()));
  if (!bulletNumbers.every((number) => projectNumbers.has(number))) return false;

  const bulletTokens = comparisonTokens(bullet);
  const projectTokens = comparisonTokens(projectText);
  if (bulletTokens.size < 3) return false;
  const shared = [...bulletTokens].filter((word) => projectTokens.has(word)).length;
  return shared >= 3 && shared / bulletTokens.size >= 0.7;
}

export function isProjectDuplicatedByExperience(
  project: { name: string; subtitle?: string; stack?: string | string[]; text: string },
  experienceBullets: string[]
): boolean {
  const projectText = [
    project.name,
    project.subtitle ?? "",
    ...(Array.isArray(project.stack) ? project.stack : [project.stack ?? ""]),
    project.text,
  ]
    .filter(Boolean)
    .join(" ");
  const titleTokens = comparisonTokens([project.name, project.subtitle ?? ""].join(" "));
  const projectTokens = comparisonTokens(projectText);

  return experienceBullets.some((bullet) => {
    if (isExperienceBulletCoveredByProject(bullet, projectText)) return true;

    const bulletTokens = comparisonTokens(bullet);
    if (Math.min(titleTokens.size, bulletTokens.size) < 2) return false;
    const bulletNumbers = experienceBulletNumericDetails(bullet).map((value) => value.toLowerCase());
    const projectNumbers = new Set(experienceBulletNumericDetails(projectText).map((value) => value.toLowerCase()));
    if (bulletNumbers.some((number) => !projectNumbers.has(number))) return false;

    const sharedTitle = [...titleTokens].filter((word) => bulletTokens.has(word)).length;
    const sharedContent = [...projectTokens].filter((word) => bulletTokens.has(word)).length;
    const titleOverlap = sharedTitle / titleTokens.size;
    const contentOverlap = sharedContent / Math.min(projectTokens.size, bulletTokens.size);
    return titleOverlap >= 0.8 && contentOverlap >= 0.7;
  });
}
