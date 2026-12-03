import { NextRequest, NextResponse } from "next/server";
import { getKnowledgeBase, hasKnowledgeBaseTrack, updateKnowledgeBase } from "@/lib/knowledge-base";
import {
  applyClaim,
  findClaimEvidence,
  findClaimEvidenceWithProject,
  partitionClaimEvidence,
  type ClaimResult,
  type ClaimTarget,
} from "@/lib/matching/claim";
import type { KnowledgeBase } from "@/lib/knowledge-base/types";
import { isResumeTrack } from "@/lib/knowledge-base/types";
import { getAuthenticatedAccount } from "@/lib/session";
import { visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";

export const maxDuration = 300;

interface IncomingClaim {
  keyword: string;
  target: ClaimTarget;
  note?: string;
  supportingProjectIds?: string[];
}

function parseTarget(value: unknown): ClaimTarget | null {
  if (!value || typeof value !== "object") return null;
  const target = value as Record<string, unknown>;
  if (target.type === "general") return { type: "general" };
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

export async function POST(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    const body = await req.json();
    const rawTrack = body?.track;
    const track = rawTrack === undefined ? "core-ai" : rawTrack;
    if (!isResumeTrack(track) || !(await hasKnowledgeBaseTrack(account.dataScope, track))) {
      return NextResponse.json({ error: "Choose an available Knowledge Base type." }, { status: 400 });
    }
    const rawClaims: unknown[] = Array.isArray(body?.claims)
      ? body.claims
      : (Array.isArray(body?.keywords) ? body.keywords : [body?.keyword]).map((keyword: unknown) => ({
          keyword,
          target: body?.target,
          note: body?.note,
        }));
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
      if (target.type === "experience" && supportingProjectIds.length === 0) {
        return NextResponse.json({ error: "Choose at least one supporting project for each experience." }, { status: 400 });
      }
      if (supportingProjectIds.length > 0 && target.type !== "experience") {
        return NextResponse.json({ error: "Projects can only be mapped to experience placements." }, { status: 400 });
      }
      claims.push({
        keyword,
        target,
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
    const results: ClaimResult[] = [];
    for (const claim of partition.readyToApply) {
      const result = await applyClaim(kb, {
        keywords: [claim.keyword],
        target: claim.target,
        note: claim.note,
        supportingContext: claim.supportingContext,
      });
      const placement = placementFor(claim.target);
      const verifiedEvidence = claim.evidence.supported ? claim.evidence.evidence : claim.note!;
      kb.confirmedSkillClaims ??= [];
      kb.confirmedSkillClaims = [
        ...kb.confirmedSkillClaims.filter(
          (existing) =>
            existing.keyword.toLowerCase() !== claim.keyword.toLowerCase() ||
            existing.placementType !== placement.placementType ||
            existing.placementId !== placement.placementId
        ),
        {
          keyword: claim.keyword,
          evidence: verifiedEvidence,
          ...placement,
          ...(claim.supportingProjectIds ? { supportingProjectIds: claim.supportingProjectIds } : {}),
          placementLabel: result.where,
          verificationSource: claim.evidence.supported ? "knowledge-base" : "candidate-clarification",
          verifiedAt: new Date().toISOString(),
        },
      ];
      results.push(result);
    }

    if (results.length > 0) await updateKnowledgeBase(kb, track, account.dataScope);
    return NextResponse.json({
      results,
      needsContext: partition.needsContext,
      unsupportedPlacements: partition.unsupportedPlacements,
    });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not save those skills.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
