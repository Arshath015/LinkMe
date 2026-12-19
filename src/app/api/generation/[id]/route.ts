import { NextRequest, NextResponse } from "next/server";
import { deleteGeneration, getGeneration } from "@/lib/store";
import { ensureCurrentResumeFiles, rerenderGeneration } from "@/lib/pipeline/rerender";
import { attachResumeSourceMap, synchronizeResumeEditsToKnowledgeBase } from "@/lib/knowledge-base/sync-resume";
import { getKnowledgeBase, hasKnowledgeBaseTrack } from "@/lib/knowledge-base";
import { getAuthenticatedAccount } from "@/lib/session";
import { normalizeConfirmedKeywordPlacementGroups } from "@/lib/matching/claim-groups";

export const maxDuration = 30;

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  try {
    const record = await getGeneration(id, account.dataScope);
    if (!record) return NextResponse.json({ error: "Not found." }, { status: 404 });
    const currentRecord = await ensureCurrentResumeFiles(record, account.dataScope);
    const track = currentRecord.track ?? currentRecord.resolvedResume.track ?? "core-ai";
    if (!(await hasKnowledgeBaseTrack(account.dataScope, track))) {
      return NextResponse.json(currentRecord);
    }
    const kb = await getKnowledgeBase(track, account.dataScope);
    return NextResponse.json(attachResumeSourceMap(currentRecord, kb));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load this resume.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  try {
    const body = await req.json();
    if (!body?.resolvedResume || !Array.isArray(body?.coverLetterParagraphs)) {
      return NextResponse.json({ error: "resolvedResume and coverLetterParagraphs are required." }, { status: 400 });
    }
    if (body.syncKnowledgeBase !== undefined && typeof body.syncKnowledgeBase !== "boolean") {
      return NextResponse.json({ error: "syncKnowledgeBase must be a boolean." }, { status: 400 });
    }
    const previousRecord = await getGeneration(id, account.dataScope);
    if (!previousRecord) return NextResponse.json({ error: "Not found." }, { status: 404 });
    const track = previousRecord.track ?? previousRecord.resolvedResume.track ?? "core-ai";
    const kb = await getKnowledgeBase(track, account.dataScope);
    const previousForSync = attachResumeSourceMap(previousRecord, kb);
    const updated = await rerenderGeneration({
      id,
      resolvedResume: body.resolvedResume,
      coverLetterParagraphs: body.coverLetterParagraphs,
      confirmedKeywords: Array.isArray(body.confirmedKeywords)
        ? body.confirmedKeywords
            .filter((keyword: unknown): keyword is string => typeof keyword === "string")
            .map((keyword: string) => keyword.trim())
            .filter((keyword: string) => keyword.length > 0 && keyword.length <= 80)
            .slice(0, 40)
        : undefined,
      confirmedKeywordPlacements: Array.isArray(body.confirmedKeywordPlacements)
        ? normalizeConfirmedKeywordPlacementGroups(
            body.confirmedKeywordPlacements,
            Array.isArray(body.confirmedKeywords) ? body.confirmedKeywords : []
          )
        : undefined,
      dataScope: account.dataScope,
    });
    if (body.syncKnowledgeBase !== true) return NextResponse.json(updated);
    try {
      const updatedForSync = attachResumeSourceMap(updated, kb);
      const knowledgeBaseSync = await synchronizeResumeEditsToKnowledgeBase(
        previousForSync,
        updatedForSync,
        account.dataScope
      );
      return NextResponse.json({ ...updatedForSync, knowledgeBaseSync });
    } catch (error) {
      const message = error instanceof Error ? error.message : "The resume was saved, but Knowledge Base synchronization failed.";
      return NextResponse.json({
        ...updated,
        knowledgeBaseSyncError: message,
      });
    }
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not save edits.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function DELETE(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  try {
    const deleted = await deleteGeneration(id, account.dataScope);
    if (!deleted) return NextResponse.json({ error: "Not found." }, { status: 404 });
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete this resume.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
