import type { KnowledgeBase } from "@/lib/knowledge-base/types";

type ConfirmedSkillClaim = NonNullable<KnowledgeBase["confirmedSkillClaims"]>[number];

export function evidenceForConfirmedSkillClaim(kb: KnowledgeBase, claim: ConfirmedSkillClaim): string {
  if (typeof claim.evidence === "string") return claim.evidence;
  if (!claim.evidenceGroupId) return "";
  return kb.confirmedSkillClaimGroups?.find((group) => group.id === claim.evidenceGroupId)?.evidence ?? "";
}
