import { canonicalJdKeywordKey } from "@/lib/jd/keywords";
import type { ResolvedResume } from "@/lib/types";

function normalizedPhrase(value: string): string {
  return value
    .normalize("NFKC")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .replace(/\s+/g, " ");
}

export function skillCategoryKey(category: string): string {
  return normalizedPhrase(category);
}

export function skillItemKey(item: string): string {
  const phrase = normalizedPhrase(canonicalJdKeywordKey(item));
  if (["python programming", "python programming language"].includes(phrase)) return "python";
  if (["llm", "llms", "large language model", "large language models"].includes(phrase)) {
    return "large language model";
  }
  if (phrase === "rest apis") return "rest api";

  const words = phrase.split(" ");
  const last = words[words.length - 1];
  if (
    words.length > 0 &&
    last.length > 4 &&
    last.endsWith("ies") &&
    !["series", "species"].includes(last)
  ) {
    words[words.length - 1] = `${last.slice(0, -3)}y`;
  } else if (
    words.length > 0 &&
    last.length > 4 &&
    last.endsWith("s") &&
    !/(?:ss|us|is|ops)$/.test(last)
  ) {
    words[words.length - 1] = last.slice(0, -1);
  }
  return words.join(" ");
}

export function normalizeResolvedResumeSkills(resume: ResolvedResume): ResolvedResume {
  const groups = new Map<string, { category: string; sourceCategory?: string; items: string[] }>();
  const seenItems = new Set<string>();

  for (const skill of resume.skills) {
    const categoryKey = skillCategoryKey(skill.category);
    if (!categoryKey) continue;

    let group = groups.get(categoryKey);
    if (!group) {
      group = {
        category: skill.category.trim(),
        sourceCategory: skill.sourceCategory,
        items: [],
      };
      groups.set(categoryKey, group);
    } else if (!group.sourceCategory && skill.sourceCategory) {
      group.sourceCategory = skill.sourceCategory;
    }

    for (const rawItem of skill.items.split(/[,;]\s*/)) {
      const item = rawItem.trim();
      const key = skillItemKey(item);
      if (!item || !key || seenItems.has(key)) continue;
      seenItems.add(key);
      group.items.push(item);
    }
  }

  const skills = [...groups.values()]
    .filter((group) => group.items.length > 0)
    .map(({ category, sourceCategory, items }) => ({
      category,
      items: items.join(", "),
      ...(sourceCategory ? { sourceCategory } : {}),
    }));

  return { ...resume, skills };
}
