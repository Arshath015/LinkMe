import { NextRequest, NextResponse } from "next/server";
import { hasKnowledgeBaseTrack, restoreKnowledgeBaseBackup } from "@/lib/knowledge-base";
import { isResumeTrack } from "@/lib/knowledge-base/types";
import { getAuthenticatedAccount } from "@/lib/session";

export async function POST(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const requestedTrack = req.nextUrl.searchParams.get("track");
  const track = requestedTrack === null ? "core-ai" : requestedTrack;
  if (!isResumeTrack(track) || !(await hasKnowledgeBaseTrack(account.dataScope, track))) {
    return NextResponse.json({ error: "That Knowledge Base type is not available for this account." }, { status: 404 });
  }
  const restored = await restoreKnowledgeBaseBackup(track, account.dataScope);
  if (!restored) {
    return NextResponse.json({ error: "No previous version to restore." }, { status: 404 });
  }
  return NextResponse.json(restored);
}
