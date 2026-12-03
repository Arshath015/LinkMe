import { NextRequest, NextResponse } from "next/server";
import {
  getKnowledgeBaseVersion,
  hasKnowledgeBaseTrack,
  restoreKnowledgeBaseVersion,
} from "@/lib/knowledge-base";
import { isResumeTrack } from "@/lib/knowledge-base/types";
import { getAuthenticatedAccount } from "@/lib/session";

async function getTrack(req: NextRequest) {
  const requestedTrack = req.nextUrl.searchParams.get("track") ?? "core-ai";
  if (!isResumeTrack(requestedTrack)) return null;
  return requestedTrack;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ versionId: string }> }
) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const track = await getTrack(req);
  if (!track) return NextResponse.json({ error: "Invalid resume type." }, { status: 400 });
  if (!(await hasKnowledgeBaseTrack(account.dataScope, track))) {
    return NextResponse.json({ error: "That Knowledge Base type is not available for this account." }, { status: 404 });
  }
  const { versionId } = await params;
  try {
    const version = await getKnowledgeBaseVersion(versionId, track, account.dataScope);
    if (!version) return NextResponse.json({ error: "Knowledge Base version not found." }, { status: 404 });
    return NextResponse.json(version);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load this Knowledge Base version.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ versionId: string }> }
) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const track = await getTrack(req);
  if (!track) return NextResponse.json({ error: "Invalid resume type." }, { status: 400 });
  if (!(await hasKnowledgeBaseTrack(account.dataScope, track))) {
    return NextResponse.json({ error: "That Knowledge Base type is not available for this account." }, { status: 404 });
  }
  const { versionId } = await params;
  try {
    const restored = await restoreKnowledgeBaseVersion(versionId, track, account.dataScope);
    if (!restored) return NextResponse.json({ error: "Knowledge Base version not found." }, { status: 404 });
    return NextResponse.json(restored);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not restore this Knowledge Base version.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
