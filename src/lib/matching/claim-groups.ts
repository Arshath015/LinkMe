import { canonicalJdKeywordKey } from "@/lib/jd/keywords";
import type { ConfirmedKeywordPlacementGroup } from "@/lib/types";

export type ClaimGroupTarget =
  | { type: "experience"; experienceId: string }
  | { type: "project"; projectId: string }
  | { type: "general" };

export interface ClaimGroupRequest {
  keywords: string[];
  target: ClaimGroupTarget;
  note?: string;
  supportingProjectIds?: string[];
}

export function toClaimGroupRequest(group: ConfirmedKeywordPlacementGroup): ClaimGroupRequest | null {
  let target: ClaimGroupTarget;
  if (group.placementType === "experience") {
    if (!group.placementId) return null;
    target = { type: "experience", experienceId: group.placementId };
  } else if (group.placementType === "project") {
    if (!group.placementId) return null;
    target = { type: "project", projectId: group.placementId };
  } else {
    target = { type: "general" };
  }
  return {
    keywords: group.keywords,
    target,
    ...(group.note ? { note: group.note } : {}),
    ...(group.supportingProjectIds?.length ? { supportingProjectIds: group.supportingProjectIds } : {}),
  };
}

export function normalizeConfirmedKeywordPlacementGroups(
  value: unknown,
  allowedKeywords?: string[]
): ConfirmedKeywordPlacementGroup[] {
  if (!Array.isArray(value)) return [];
  const allowed = allowedKeywords
    ? new Set(allowedKeywords.map(canonicalJdKeywordKey).filter(Boolean))
    : null;
  const groups: ConfirmedKeywordPlacementGroup[] = [];
  const seen = new Set<string>();
  let totalKeywords = 0;

  for (const raw of value.slice(0, 25)) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    if (!Array.isArray(item.keywords) || item.keywords.length === 0) continue;
    if (item.placementType !== "experience" && item.placementType !== "project" && item.placementType !== "skills") {
      continue;
    }
    const placementId =
      item.placementType !== "skills" && typeof item.placementId === "string"
        ? item.placementId.trim().slice(0, 100)
        : "";
    if (item.placementType !== "skills" && !placementId) continue;
    const keywords: string[] = [];
    for (const rawKeyword of item.keywords) {
      if (typeof rawKeyword !== "string") continue;
      const keyword = rawKeyword.trim().slice(0, 80);
      const key = canonicalJdKeywordKey(keyword);
      if (!key || seen.has(key) || (allowed && !allowed.has(key))) continue;
      seen.add(key);
      keywords.push(keyword);
      totalKeywords++;
      if (totalKeywords >= 25) break;
    }
    if (keywords.length === 0) continue;
    const supportingProjectIds = item.placementType === "experience" && Array.isArray(item.supportingProjectIds)
      ? [...new Set(item.supportingProjectIds
          .filter((id): id is string => typeof id === "string")
          .map((id) => id.trim().slice(0, 100))
          .filter(Boolean))]
          .slice(0, 20)
      : undefined;
    const note = typeof item.note === "string" ? item.note.trim().slice(0, 300) : "";
    groups.push({
      keywords,
      placementType: item.placementType,
      ...(placementId ? { placementId } : {}),
      ...(supportingProjectIds?.length ? { supportingProjectIds } : {}),
      ...(note ? { note } : {}),
    });
    if (totalKeywords >= 25) break;
  }
  return groups;
}

export function confirmedKeywordsFromPlacements(
  keywords: string[],
  groups: ConfirmedKeywordPlacementGroup[]
): string[] {
  const result = new Map<string, string>();
  for (const keyword of [...keywords, ...groups.flatMap((group) => group.keywords)]) {
    const trimmed = keyword.trim();
    const key = canonicalJdKeywordKey(trimmed);
    if (key && !result.has(key)) result.set(key, trimmed);
  }
  return [...result.values()];
}

export function groupClaimsById<T extends { groupId?: string }>(claims: T[]): T[][] {
  const groups = new Map<string, T[]>();
  claims.forEach((claim, index) => {
    const key = claim.groupId ?? `single-${index}`;
    const group = groups.get(key) ?? [];
    group.push(claim);
    groups.set(key, group);
  });
  return [...groups.values()];
}
