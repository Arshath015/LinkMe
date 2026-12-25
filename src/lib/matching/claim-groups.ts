import { canonicalJdKeywordKey } from "@/lib/jd/keywords";
import type { ConfirmedKeywordPlacementGroup, PlacementTarget } from "@/lib/types";

export type ClaimGroupTarget = PlacementTarget;

export interface ClaimGroupRequest {
  keywords: string[];
  placements: ClaimGroupTarget[];
  note?: string;
}

function projectIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(
    value
      .filter((id): id is string => typeof id === "string")
      .map((id) => id.trim().slice(0, 100))
      .filter(Boolean)
  )].slice(0, 20);
}

function normalizePlacementTarget(value: unknown): PlacementTarget | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const target = value as Record<string, unknown>;
  if (target.type === "skills") return { type: "skills" };
  if (target.type === "experience" && typeof target.experienceId === "string") {
    const experienceId = target.experienceId.trim().slice(0, 100);
    if (!experienceId) return null;
    const supportingProjectIds = projectIds(target.supportingProjectIds);
    return {
      type: "experience",
      experienceId,
      ...(supportingProjectIds.length ? { supportingProjectIds } : {}),
    };
  }
  if (target.type === "project" && typeof target.projectId === "string") {
    const projectId = target.projectId.trim().slice(0, 100);
    return projectId ? { type: "project", projectId } : null;
  }
  return null;
}

export function confirmedPlacementTargets(group: ConfirmedKeywordPlacementGroup): PlacementTarget[] {
  if (group.placements?.length) {
    return group.placements.flatMap((target) => {
      const normalized = normalizePlacementTarget(target);
      return normalized ? [normalized] : [];
    });
  }
  if (group.placementType === "skills") return [{ type: "skills" }];
  if (!group.placementId) return [];
  if (group.placementType === "project") {
    return [{ type: "project", projectId: group.placementId }];
  }
  return [{
    type: "experience",
    experienceId: group.placementId,
    ...(group.supportingProjectIds?.length
      ? { supportingProjectIds: group.supportingProjectIds }
      : {}),
  }];
}

export function confirmedPlacementsExistInKnowledgeBase(
  group: ConfirmedKeywordPlacementGroup,
  knowledgeBase: {
    experience: { id: string }[];
    projects: { id: string; experienceIds?: string[] }[];
  }
): boolean {
  const placements = confirmedPlacementTargets(group);
  return placements.length > 0 && placements.every((placement) => {
    if (placement.type === "skills") return true;
    if (placement.type === "project") {
      return knowledgeBase.projects.some((project) => project.id === placement.projectId);
    }
    return knowledgeBase.experience.some((experience) =>
      experience.id === placement.experienceId &&
      (placement.supportingProjectIds ?? []).every((projectId) =>
        knowledgeBase.projects.some(
          (project) => project.id === projectId && project.experienceIds?.includes(experience.id)
        )
      )
    );
  });
}

function placementFields(target: PlacementTarget): Pick<
  ConfirmedKeywordPlacementGroup,
  "placementType" | "placementId" | "supportingProjectIds"
> {
  if (target.type === "skills") return { placementType: "skills" };
  if (target.type === "project") {
    return { placementType: "project", placementId: target.projectId };
  }
  return {
    placementType: "experience",
    placementId: target.experienceId,
    ...(target.supportingProjectIds?.length
      ? { supportingProjectIds: target.supportingProjectIds }
      : {}),
  };
}

export function toClaimGroupRequest(group: ConfirmedKeywordPlacementGroup): ClaimGroupRequest | null {
  const placements = confirmedPlacementTargets(group);
  if (placements.length === 0) return null;
  return {
    keywords: group.keywords,
    placements,
    ...(group.note ? { note: group.note } : {}),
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
  const totalKeywords = new Set<string>();
  const groups = new Map<string, ConfirmedKeywordPlacementGroup>();

  for (const raw of value.slice(0, 25)) {
    if (typeof raw !== "object" || raw === null || Array.isArray(raw)) continue;
    const item = raw as Record<string, unknown>;
    if (!Array.isArray(item.keywords) || item.keywords.length === 0) continue;

    const rawPlacements = Array.isArray(item.placements)
      ? item.placements
      : item.placement
        ? [item.placement]
        : [{
          type: item.placementType === "experience"
            ? "experience"
            : item.placementType === "project"
              ? "project"
              : item.placementType === "skills"
                ? "skills"
                : "",
          experienceId: item.placementId,
          projectId: item.placementId,
          supportingProjectIds: item.supportingProjectIds,
        }];
    const placements = rawPlacements
      .flatMap((target) => {
        const normalized = normalizePlacementTarget(target);
        return normalized ? [normalized] : [];
      })
      .filter((target, index, targets) =>
        targets.findIndex((candidate) => JSON.stringify(candidate) === JSON.stringify(target)) === index
      )
      .slice(0, 20);
    if (placements.length === 0) continue;

    const localKeywords = new Set<string>();
    const keywords: string[] = [];
    for (const rawKeyword of item.keywords) {
      if (typeof rawKeyword !== "string") continue;
      const keyword = rawKeyword.trim().slice(0, 80);
      const key = canonicalJdKeywordKey(keyword);
      if (!key || localKeywords.has(key) || (allowed && !allowed.has(key))) continue;
      if (!totalKeywords.has(key) && totalKeywords.size >= 25) continue;
      localKeywords.add(key);
      totalKeywords.add(key);
      keywords.push(keyword);
    }
    if (keywords.length === 0) continue;

    const note = typeof item.note === "string" ? item.note.trim().slice(0, 300) : "";
    const signature = JSON.stringify([
      keywords.map(canonicalJdKeywordKey).sort(),
      note,
    ]);
    const existing = groups.get(signature);
    if (existing) {
      const mergedPlacements = [...confirmedPlacementTargets(existing)];
      for (const target of placements) {
        if (!mergedPlacements.some((candidate) => JSON.stringify(candidate) === JSON.stringify(target))) {
          mergedPlacements.push(target);
        }
      }
      existing.placements = mergedPlacements.slice(0, 20);
      continue;
    }

    groups.set(signature, {
      keywords,
      placements,
      ...placementFields(placements[0]),
      ...(note ? { note } : {}),
    });
  }
  return [...groups.values()];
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
    const target = (claim as T & { target?: PlacementTarget }).target;
    const targetKey = target ? JSON.stringify(target) : "";
    const key = `${claim.groupId ?? `single-${index}`}|${targetKey}`;
    const group = groups.get(key) ?? [];
    group.push(claim);
    groups.set(key, group);
  });
  return [...groups.values()];
}
