import { NextRequest, NextResponse } from "next/server";
import {
  hasKnowledgeBaseTrack,
  listKnowledgeBaseVersions,
} from "@/lib/knowledge-base";
import { isResumeTrack } from "@/lib/knowledge-base/types";
import { getAuthenticatedAccount } from "@/lib/session";

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const requestedTrack = req.nextUrl.searchParams.get("track") ?? "core-ai";
  if (!isResumeTrack(requestedTrack)) {
    return NextResponse.json({ error: "Invalid resume type." }, { status: 400 });
  }
  if (!(await hasKnowledgeBaseTrack(account.dataScope, requestedTrack))) {
    return NextResponse.json({ error: "That Knowledge Base type is not available for this account." }, { status: 404 });
  }
  try {
    return NextResponse.json(await listKnowledgeBaseVersions(requestedTrack, account.dataScope));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load Knowledge Base history.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
