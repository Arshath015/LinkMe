import { NextRequest, NextResponse } from "next/server";
import { getGeneration } from "@/lib/store";
import { applyAtsImprovements, computeAtsScore } from "@/lib/matching/ats-score";
import { getKnowledgeBase } from "@/lib/knowledge-base";
import { applyKnowledgeBaseVisibilityToResume, visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import {
  addApprovedEvidenceToResume,
  findKnowledgeBaseEvidence,
  type ApprovedEvidenceSelection,
} from "@/lib/matching/evidence";
import type { KnowledgeBaseEvidenceType, ResolvedResume } from "@/lib/types";
import { getAuthenticatedAccount } from "@/lib/session";

export const maxDuration = 300;

const reviewableTypes = new Set<KnowledgeBaseEvidenceType>([
  "achievement",
  "project",
  "skill",
  "education",
  "certification",
]);

function looksLikeResume(v: unknown): v is ResolvedResume {
  const r = v as ResolvedResume | undefined;
  return (
    !!r &&
    typeof r.summary === "string" &&
    Array.isArray(r.experience) &&
    r.experience.every((e) => Array.isArray(e?.bullets)) &&
    Array.isArray(r.skills) &&
    Array.isArray(r.projects)
  );
}

/**
 * Returns a copy of the resume with the missing ATS keywords it can truthfully
 * carry added to its skills lines (see applyAtsImprovements).
 * Nothing is saved here - the client loads the result into the editor as
 * unsaved changes so the user can review it before saving.
 */
export async function POST(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    const body = await req.json();
    const { id, resume } = body;
    const record = typeof id === "string" ? await getGeneration(id, account.dataScope) : null;
    if (!record) return NextResponse.json({ error: "Generation not found." }, { status: 404 });

    const rawKb = await getKnowledgeBase(record.track ?? "core-ai", account.dataScope);
    const kb = visibleKnowledgeBase(rawKb);
    // Prefer the client's current (possibly edited, unsaved) content so
    // applying suggestions never throws away the user's own edits.
    const base = applyKnowledgeBaseVisibilityToResume(
      looksLikeResume(resume) ? resume : record.resolvedResume,
      rawKb
    );
    // Recompute what is missing from the text being edited, rather than
    // trusting the list saved with the record.
    const { missingKeywords } = computeAtsScore(base, record.jdAnalysis);
    const rawSelections = body?.approvedEvidence;
    const result = rawSelections === undefined
      ? await applyAtsImprovements(base, record.jdAnalysis, missingKeywords)
      : { resolvedResume: base, applied: [], gaps: missingKeywords };
    if (rawSelections !== undefined) {
      if (!Array.isArray(rawSelections) || rawSelections.length > 40) {
        return NextResponse.json({ error: "Select no more than 40 evidence records at a time." }, { status: 400 });
      }
      const selections: ApprovedEvidenceSelection[] = rawSelections.filter(
        (item: unknown): item is ApprovedEvidenceSelection =>
          typeof item === "object" &&
          item !== null &&
          typeof (item as Record<string, unknown>).id === "string" &&
          typeof (item as Record<string, unknown>).keyword === "string" &&
          String((item as Record<string, unknown>).id).length <= 300 &&
          String((item as Record<string, unknown>).keyword).length <= 80
      );
      if (selections.length !== rawSelections.length) {
        return NextResponse.json({ error: "Each approved item needs a valid evidence record and keyword." }, { status: 400 });
      }
      const validSelections = selections.filter((selection) =>
        findKnowledgeBaseEvidence(kb, selection.keyword).some(
          (evidence) =>
            evidence.id === selection.id &&
            (evidence.strength === "direct" || (evidence.sourceType === "skill" && evidence.strength === "related")) &&
            reviewableTypes.has(evidence.sourceType)
        )
      );
      if (validSelections.length !== selections.length) {
        return NextResponse.json(
          { error: "Some selected evidence is no longer available. Review the current Knowledge Base evidence and try again." },
          { status: 409 }
        );
      }
      const added = addApprovedEvidenceToResume(result.resolvedResume, kb, selections);
      return NextResponse.json({
        ...result,
        resolvedResume: added.resolvedResume,
        applied: [...new Set([...result.applied, ...added.applied])],
        gaps: computeAtsScore(added.resolvedResume, record.jdAnalysis).missingKeywords,
        evidenceCandidates: [],
      });
    }

    const evidenceCandidates = missingKeywords.flatMap((keyword) =>
      findKnowledgeBaseEvidence(kb, keyword).filter(
        (evidence) =>
          (evidence.strength === "direct" || (evidence.sourceType === "skill" && evidence.strength === "related")) &&
          reviewableTypes.has(evidence.sourceType)
      )
    );
    return NextResponse.json({ ...result, evidenceCandidates });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not apply suggestions.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
