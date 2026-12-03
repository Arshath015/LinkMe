import { NextRequest, NextResponse } from "next/server";
import { getGeneration } from "@/lib/store";
import { suggestAtsImprovements, computeAtsScore } from "@/lib/matching/ats-score";
import { getAuthenticatedAccount } from "@/lib/session";
import { getKnowledgeBase } from "@/lib/knowledge-base";
import { applyKnowledgeBaseVisibilityToResume } from "@/lib/knowledge-base/visibility";

export const maxDuration = 30;

export async function POST(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    const { id } = await req.json();
    const record = typeof id === "string" ? await getGeneration(id, account.dataScope) : null;
    if (!record) return NextResponse.json({ error: "Generation not found." }, { status: 404 });

    const kb = await getKnowledgeBase(record.track ?? "core-ai", account.dataScope);
    const resume = applyKnowledgeBaseVisibilityToResume(record.resolvedResume, kb);
    const { missingKeywords } = computeAtsScore(resume, record.jdAnalysis);
    const result = await suggestAtsImprovements(resume, record.jdAnalysis, missingKeywords);
    return NextResponse.json(result);
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not generate suggestions.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
