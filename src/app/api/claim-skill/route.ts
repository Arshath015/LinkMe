import { NextRequest, NextResponse } from "next/server";
import { v4 as uuidv4 } from "uuid";
import { getKnowledgeBase, hasKnowledgeBaseTrack, updateKnowledgeBase } from "@/lib/knowledge-base";
import {
  applyClaim,
  findClaimEvidence,
  findClaimEvidenceWithProject,
  partitionClaimEvidence,
  type ClaimEvidenceMatch,
  type ClaimResult,
  type ClaimTarget,
} from "@/lib/matching/claim";
import type { ConfirmedKeywordPlacementGroup } from "@/lib/types";
import type { KnowledgeBase } from "@/lib/knowledge-base/types";
import { isResumeTrack } from "@/lib/knowledge-base/types";
import { getAuthenticatedAccount } from "@/lib/session";
import { visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import { groupClaimsById } from "@/lib/matching/claim-groups";
import { withSafeApiErrors } from "@/lib/api/safe-handler";

export const maxDuration = 300;

interface IncomingClaim {
  keyword: string;
  target: ClaimTarget;
  groupId: string;
  note?: string;
  supportingProjectIds?: string[];
}

function parseTarget(value: unknown): ClaimTarget | null {
  if (!value || typeof value !== "object") return null;
  const target = value as Record<string, unknown>;
  if (target.type === "general" || target.type === "skills") return { type: "general" };
  if (target.type === "experience" && typeof target.experienceId === "string") {
    return { type: "experience", experienceId: target.experienceId };
  }
  if (target.type === "project" && typeof target.projectId === "string") {
    return { type: "project", projectId: target.projectId };
  }
  if (target.type === "bullet" && typeof target.experienceId === "string" && typeof target.bulletId === "string") {
    return { type: "bullet", experienceId: target.experienceId, bulletId: target.bulletId };
  }
  return null;
}

function placementFor(
  target: ClaimTarget
): Pick<NonNullable<KnowledgeBase["confirmedSkillClaims"]>[number], "placementType" | "placementId"> {
  if (target.type === "project") return { placementType: "project", placementId: target.projectId };
  if (target.type === "experience" || target.type === "bullet") {
    return { placementType: "experience", placementId: target.experienceId };
  }
  return { placementType: "skills" };
}

function placementLabel(kb: KnowledgeBase, target: ClaimTarget, supportingProjectIds: string[] = []): string {
  let label: string;
  if (target.type === "experience" || target.type === "bullet") {
    const index = kb.experience.findIndex((entry) => entry.id === target.experienceId);
    const experience = kb.experience[index];
    if (!experience) throw new Error("That experience no longer exists in the knowledge base.");
    label = `Experience ${index + 1} - ${experience.company}`;
  } else if (target.type === "project") {
    const project = kb.projects.find((entry) => entry.id === target.projectId);
    if (!project) throw new Error("That project no longer exists in the knowledge base.");
    label = project.name;
  } else {
    label = "Skills section";
  }
  if (supportingProjectIds.length === 0) return label;
  const projectNames = supportingProjectIds
    .map((id) => kb.projects.find((entry) => entry.id === id)?.name)
    .filter((name): name is string => Boolean(name));
  return projectNames.length > 0 ? `${label} (mapped projects: ${projectNames.join(", ")})` : label;
}

async function post(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    const body = await req.json();
    const rawTrack = body?.track;
    const track = rawTrack === undefined ? "core-ai" : rawTrack;
    if (!isResumeTrack(track) || !(await hasKnowledgeBaseTrack(account.dataScope, track))) {
      return NextResponse.json({ error: "Choose an available Knowledge Base type." }, { status: 400 });
    }
    const rawClaims: unknown[] = [];
    if (Array.isArray(body?.groups)) {
      if (body.groups.length === 0 || body.groups.length > 25) {
        return NextResponse.json({ error: "Select no more than 25 keywords and their placements." }, { status: 400 });
      }
      let totalKeywords = 0;
      for (const rawGroup of body.groups) {
        if (!rawGroup || typeof rawGroup !== "object" || Array.isArray(rawGroup)) {
          return NextResponse.json({ error: "Each group needs keywords and one placement." }, { status: 400 });
        }
        const group = rawGroup as Record<string, unknown>;
        if (!Array.isArray(group.keywords) || group.keywords.length === 0) {
          return NextResponse.json({ error: "Each group needs keywords and one placement." }, { status: 400 });
        }
        const rawPlacements = Array.isArray(group.placements)
          ? group.placements
          : group.target
            ? [group.target]
            : group.placement
              ? [group.placement]
            : [];
        if (rawPlacements.length === 0 || rawPlacements.length > 20) {
          return NextResponse.json({ error: "Each group needs between 1 and 20 placements." }, { status: 400 });
        }
        if (!group.keywords.every((keyword) => typeof keyword === "string")) {
          return NextResponse.json({ error: "Each group needs valid keyword names." }, { status: 400 });
        }
        const groupId = uuidv4();
        const keywords = [
          ...new Map(
            (group.keywords as string[])
              .map((keyword) => keyword.trim())
              .filter(Boolean)
              .map((keyword) => [keyword.toLowerCase(), keyword] as const)
          ).values(),
        ];
        if (keywords.length === 0) {
          return NextResponse.json({ error: "Each group needs at least one valid keyword." }, { status: 400 });
        }
        totalKeywords += keywords.length;
        if (totalKeywords > 25 || keywords.some((keyword) => keyword.length > 80)) {
          return NextResponse.json({ error: "Select no more than 25 valid keywords." }, { status: 400 });
        }
        if (rawClaims.length + keywords.length * rawPlacements.length > 50) {
          return NextResponse.json(
            { error: "A confirmation can include no more than 50 keyword placements." },
            { status: 400 }
          );
        }
        rawClaims.push(
          ...keywords.flatMap((keyword) =>
            rawPlacements.map((placement) => ({
              keyword,
              target: placement,
              note: group.note,
              supportingProjectIds:
                placement &&
                typeof placement === "object" &&
                !Array.isArray(placement) &&
                Array.isArray((placement as Record<string, unknown>).supportingProjectIds)
                  ? (placement as Record<string, unknown>).supportingProjectIds
                  : group.supportingProjectIds,
              __groupId: groupId,
            }))
          )
        );
      }
    } else {
      const legacyClaims = Array.isArray(body?.claims)
        ? body.claims
        : (Array.isArray(body?.keywords) ? body.keywords : [body?.keyword]).map((keyword: unknown) => ({
              keyword,
              target: body?.target,
              note: body?.note,
            }));
      rawClaims.push(
        ...legacyClaims.map((claim: unknown) =>
          claim && typeof claim === "object"
            ? { ...(claim as Record<string, unknown>), __groupId: uuidv4() }
            : claim
        )
      );
    }
    const claims: IncomingClaim[] = [];

    if (rawClaims.length === 0 || rawClaims.length > 50) {
      return NextResponse.json({ error: "Select no more than 25 keywords and their placements." }, { status: 400 });
    }

    for (const raw of rawClaims) {
      if (!raw || typeof raw !== "object") {
        return NextResponse.json({ error: "Each keyword needs a valid placement." }, { status: 400 });
      }
      const item = raw as Record<string, unknown>;
      const target = parseTarget(item.target);
      const keyword = typeof item.keyword === "string" ? item.keyword.trim() : "";
      const note = typeof item.note === "string" ? item.note.trim().slice(0, 300) : "";
      const groupId = typeof item.__groupId === "string" ? item.__groupId : uuidv4();
      const rawProjectIds =
        item.supportingProjectIds === undefined
          ? typeof item.supportingProjectId === "string"
            ? [item.supportingProjectId]
            : []
          : Array.isArray(item.supportingProjectIds)
            ? [
                ...item.supportingProjectIds,
                ...(typeof item.supportingProjectId === "string" ? [item.supportingProjectId] : []),
              ]
            : item.supportingProjectIds;
      if (
        !target ||
        !keyword ||
        keyword.length > 80 ||
        !Array.isArray(rawProjectIds) ||
        rawProjectIds.length > 20 ||
        rawProjectIds.some((id) => typeof id !== "string" || id.trim().length > 100)
      ) {
        return NextResponse.json({ error: "Each keyword needs a valid placement." }, { status: 400 });
      }
      const supportingProjectIds = [...new Set(rawProjectIds.map((id) => id.trim()).filter(Boolean))];
      if (supportingProjectIds.length > 0 && target.type !== "experience") {
        return NextResponse.json({ error: "Projects can only be mapped to experience placements." }, { status: 400 });
      }
      claims.push({
        keyword,
        target,
        groupId,
        note: note || undefined,
        ...(supportingProjectIds.length > 0 ? { supportingProjectIds } : {}),
      });
    }

    if (claims.length === 0) {
      return NextResponse.json({ error: "Select at least one keyword and its placement." }, { status: 400 });
    }

    const current = await getKnowledgeBase(track, account.dataScope);
    const eligible = visibleKnowledgeBase(current);
    if (
      claims.some((claim) => {
        if (!claim.supportingProjectIds?.length) return false;
        if (claim.target.type !== "experience") return true;
        const experienceId = claim.target.experienceId;
        return claim.supportingProjectIds.some((projectId) => {
          const project = eligible.projects.find((entry) => entry.id === projectId);
          return !project || !project.experienceIds?.includes(experienceId);
        });
      })
    ) {
      return NextResponse.json(
        { error: "Each mapped project must be linked to the selected experience in the Knowledge Base." },
        { status: 400 }
      );
    }
    const evidence = claims.map((claim) => ({
      ...claim,
      ...(claim.supportingProjectIds?.length
        ? findClaimEvidenceWithProject(eligible, claim.keyword, claim.target, claim.supportingProjectIds)
        : { evidence: findClaimEvidence(eligible, claim.keyword, claim.target) }),
    }));
    const partition = partitionClaimEvidence(evidence, (target, claim) =>
      placementLabel(eligible, target, claim.supportingProjectIds)
    );

    const kb = JSON.parse(JSON.stringify(current)) as typeof current;
    const results: (ClaimResult & { placementGroup: ConfirmedKeywordPlacementGroup })[] = [];
    type GroupedClaim = ClaimEvidenceMatch & { groupId: string };
    const targetCountByGroup = new Map<string, Set<string>>();
    for (const claim of claims) {
      const targets = targetCountByGroup.get(claim.groupId) ?? new Set<string>();
      targets.add(JSON.stringify(claim.target));
      targetCountByGroup.set(claim.groupId, targets);
    }
    const readyClaims: GroupedClaim[] = partition.readyToApply.map((claim) => ({
      ...claim,
      groupId: claim.groupId ?? uuidv4(),
    }));
    const groupsNeedingContext = new Set(
      evidence.flatMap((claim) =>
        !claim.evidence.supported && !claim.note && claim.groupId ? [claim.groupId] : []
      )
    );
    const fullySupportedGroups = readyClaims.filter((claim) => !groupsNeedingContext.has(claim.groupId));
    for (const groupClaims of groupClaimsById(fullySupportedGroups)) {
      const first = groupClaims[0];
      const result = await applyClaim(kb, {
        keywords: groupClaims.map((claim) => claim.keyword),
        target: first.target,
        note: first.note,
        supportingContext: first.supportingContext,
      });
      const placement = placementFor(first.target);
      const placementGroup: ConfirmedKeywordPlacementGroup = {
        keywords: result.keywords,
        placements: [
          first.target.type === "project"
            ? { type: "project", projectId: first.target.projectId }
            : first.target.type === "experience" || first.target.type === "bullet"
              ? {
                  type: "experience",
                  experienceId: first.target.experienceId,
                  ...(first.supportingProjectIds?.length
                    ? { supportingProjectIds: first.supportingProjectIds }
                    : {}),
                }
              : { type: "skills" },
        ],
        placementType: placement.placementType,
        ...(placement.placementId ? { placementId: placement.placementId } : {}),
        ...(first.supportingProjectIds?.length ? { supportingProjectIds: first.supportingProjectIds } : {}),
        ...(first.note ? { note: first.note } : {}),
      };
      results.push({ ...result, placementGroup });

      kb.confirmedSkillClaims ??= [];
      for (const claim of groupClaims) {
        const sharedNote =
          (groupClaims.length > 1 || (targetCountByGroup.get(claim.groupId)?.size ?? 0) > 1) &&
          !claim.evidence.supported &&
          Boolean(claim.note);
        if (sharedNote) {
          kb.confirmedSkillClaimGroups ??= [];
          if (!kb.confirmedSkillClaimGroups.some((entry) => entry.id === claim.groupId)) {
            kb.confirmedSkillClaimGroups.push({ id: claim.groupId, evidence: claim.note! });
          }
        }

        kb.confirmedSkillClaims = [
          ...kb.confirmedSkillClaims.filter(
            (existing) =>
              existing.keyword.toLowerCase() !== claim.keyword.toLowerCase() ||
              existing.placementType !== placement.placementType ||
              existing.placementId !== placement.placementId
          ),
          {
            keyword: claim.keyword,
            ...(sharedNote
              ? { evidenceGroupId: claim.groupId }
              : { evidence: claim.evidence.supported ? claim.evidence.evidence : claim.note! }),
            ...placement,
            ...(claim.supportingProjectIds ? { supportingProjectIds: claim.supportingProjectIds } : {}),
            placementLabel: result.where,
            verificationSource: claim.evidence.supported ? "knowledge-base" : "candidate-clarification",
            verifiedAt: new Date().toISOString(),
          },
        ];
      }
    }

    const referencedGroups = new Set(
      (kb.confirmedSkillClaims ?? []).flatMap((claim) => claim.evidenceGroupId ? [claim.evidenceGroupId] : [])
    );
    kb.confirmedSkillClaimGroups = (kb.confirmedSkillClaimGroups ?? []).filter((group) =>
      referencedGroups.has(group.id)
    );

    if (results.length > 0) await updateKnowledgeBase(kb, track, account.dataScope);
    return NextResponse.json({
      results,
      needsContext: partition.needsContext,
      unsupportedPlacements: partition.unsupportedPlacements,
    });
  } catch (error) {
    const errorName = error instanceof Error ? error.name : "NonErrorThrow";
    console.error("[api]", JSON.stringify({
      event: "handler_failed",
      route: "claim-skill",
      errorCode: "CLAIM_SKILL_FAILED",
      errorName: errorName.replace(/[^A-Za-z0-9_]/g, "").slice(0, 60) || "UnknownError",
    }));
    return NextResponse.json(
      { error: "The request could not be completed.", code: "CLAIM_SKILL_FAILED" },
      { status: 500, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export const POST = withSafeApiErrors("claim-skill", post);
