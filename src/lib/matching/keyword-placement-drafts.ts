import { canonicalJdKeywordKey } from "@/lib/jd/keywords";
import {
  normalizeConfirmedKeywordPlacementGroups,
  toClaimGroupRequest,
  type ClaimGroupRequest,
} from "@/lib/matching/claim-groups";
import type { ConfirmedKeywordPlacementGroup, PlacementTarget } from "@/lib/types";

export interface KeywordPlacementDraftGroup {
  id: string;
  keywords: string[];
  placements: string[];
  projectMappings: Record<string, string[]>;
  note: string;
}

function draftId(keywords: string[]): string {
  return `keyword-group:${JSON.stringify(keywords.map(canonicalJdKeywordKey).sort())}`;
}

export function createKeywordPlacementDraft(
  keywords: string[],
  values: Partial<Omit<KeywordPlacementDraftGroup, "id" | "keywords">> & { placement?: string } = {}
): KeywordPlacementDraftGroup {
  return {
    id: draftId(keywords),
    keywords: [...keywords],
    placements: values.placements ? [...values.placements] : values.placement ? [values.placement] : [],
    projectMappings: Object.fromEntries(
      Object.entries(values.projectMappings ?? {}).map(([experienceId, projectIds]) => [
        experienceId,
        [...projectIds],
      ])
    ),
    note: values.note ?? "",
  };
}

export function reconcileKeywordPlacementDrafts(
  keywords: string[],
  existing: KeywordPlacementDraftGroup[]
): KeywordPlacementDraftGroup[] {
  const allowed = new Map(keywords.map((keyword) => [canonicalJdKeywordKey(keyword), keyword]));
  const seen = new Set<string>();
  const drafts: KeywordPlacementDraftGroup[] = [];

  for (const draft of existing) {
    const retained = draft.keywords.flatMap((keyword) => {
      const key = canonicalJdKeywordKey(keyword);
      const matchingKeyword = allowed.get(key);
      if (!matchingKeyword || seen.has(key)) return [];
      seen.add(key);
      return [matchingKeyword];
    });
    if (retained.length === 0) continue;
    drafts.push(createKeywordPlacementDraft(retained, draft));
  }

  for (const keyword of keywords) {
    const key = canonicalJdKeywordKey(keyword);
    if (seen.has(key)) continue;
    seen.add(key);
    drafts.push(createKeywordPlacementDraft([keyword]));
  }
  return drafts;
}

export function groupSelectedKeywordPlacementDrafts(
  existing: KeywordPlacementDraftGroup[],
  selectedKeywords: string[]
): KeywordPlacementDraftGroup[] {
  const selected = new Set(selectedKeywords.map(canonicalJdKeywordKey).filter(Boolean));
  if (selected.size < 2) return existing;
  const selectedInOrder = existing.flatMap((draft) =>
    draft.keywords.filter((keyword) => selected.has(canonicalJdKeywordKey(keyword)))
  );
  if (selectedInOrder.length < 2) return existing;

  const sourceDrafts = existing.filter((draft) =>
    draft.keywords.some((keyword) => selected.has(canonicalJdKeywordKey(keyword)))
  );
  const inherited = sourceDrafts.length === 1 ? sourceDrafts[0] : undefined;
  const combined = createKeywordPlacementDraft(selectedInOrder, inherited);
  const output: KeywordPlacementDraftGroup[] = [];
  let inserted = false;
  for (const draft of existing) {
    const grouped = draft.keywords.filter((keyword) => selected.has(canonicalJdKeywordKey(keyword)));
    const remaining = draft.keywords.filter((keyword) => !selected.has(canonicalJdKeywordKey(keyword)));
    if (grouped.length > 0 && !inserted) {
      output.push(combined);
      inserted = true;
    }
    if (remaining.length > 0) output.push(createKeywordPlacementDraft(remaining, draft));
  }
  return output;
}

export function ungroupKeywordPlacementDraft(
  existing: KeywordPlacementDraftGroup[],
  groupId: string
): KeywordPlacementDraftGroup[] {
  return existing.flatMap((draft) =>
    draft.id === groupId && draft.keywords.length > 1
      ? draft.keywords.map((keyword) => createKeywordPlacementDraft([keyword], draft))
      : [draft]
  );
}

export function keywordPlacementDraftsToRequests(
  drafts: KeywordPlacementDraftGroup[],
  allowedKeywords: string[]
): ClaimGroupRequest[] {
  const placements: ConfirmedKeywordPlacementGroup[] = drafts.flatMap((draft) => {
    const targets = draft.placements.flatMap((placement): PlacementTarget[] => {
      const [kind, ...idParts] = placement.split("|");
      if (placement === "general") return [{ type: "skills" }];
      if (kind === "e" && idParts[0]) {
        return [{
          type: "experience",
          experienceId: idParts[0],
          ...(draft.projectMappings[idParts[0]]?.length
            ? { supportingProjectIds: draft.projectMappings[idParts[0]] }
            : {}),
        }];
      }
      if (kind === "p" && idParts[0]) return [{ type: "project", projectId: idParts[0] }];
      if (kind === "b" && idParts.length > 0) {
        return idParts.map((experienceId) => ({
          type: "experience" as const,
          experienceId,
          ...(draft.projectMappings[experienceId]?.length
            ? { supportingProjectIds: draft.projectMappings[experienceId] }
            : {}),
        }));
      }
      return [];
    });
    const first = targets[0];
    if (!first) return [];
    const legacyFields = first.type === "skills"
      ? { placementType: "skills" as const }
      : first.type === "project"
        ? { placementType: "project" as const, placementId: first.projectId }
        : {
            placementType: "experience" as const,
            placementId: first.experienceId,
            ...(first.supportingProjectIds?.length
              ? { supportingProjectIds: first.supportingProjectIds }
              : {}),
          };
    return [{
      keywords: draft.keywords,
      placements: targets,
      ...legacyFields,
      note: draft.note.trim(),
    }];
  });
  return normalizeConfirmedKeywordPlacementGroups(placements, allowedKeywords)
    .map(toClaimGroupRequest)
    .filter((request): request is ClaimGroupRequest => request !== null);
}
