import { NextRequest, NextResponse } from "next/server";
import {
  createKnowledgeBaseTrack,
  KnowledgeBaseTrackError,
  listKnowledgeBaseTracks,
  renameKnowledgeBaseTrack,
} from "@/lib/knowledge-base";
import { isResumeTrack } from "@/lib/knowledge-base/types";
import { getAuthenticatedAccount } from "@/lib/session";

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    return NextResponse.json(await listKnowledgeBaseTracks(account.dataScope));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load Knowledge Base types.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }

  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid Knowledge Base type request." }, { status: 400 });
  }

  const { name, sourceTrackId } = body as { name?: unknown; sourceTrackId?: unknown };
  if (typeof name !== "string" || !name.trim() || name.trim().length > 50) {
    return NextResponse.json({ error: "Enter a name of 1–50 characters." }, { status: 400 });
  }
  if (sourceTrackId !== undefined && !isResumeTrack(sourceTrackId)) {
    return NextResponse.json({ error: "Choose an existing Knowledge Base to copy, or start empty." }, { status: 400 });
  }

  try {
    const track = await createKnowledgeBaseTrack(
      account.dataScope,
      name,
      sourceTrackId as string | undefined
    );
    return NextResponse.json({ track }, { status: 201 });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not create the Knowledge Base type.";
    const status = error instanceof KnowledgeBaseTrackError ? error.status : 500;
    return NextResponse.json({ error: message }, { status });
  }
}

export async function PUT(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!body || typeof body !== "object" || Array.isArray(body)) {
    return NextResponse.json({ error: "Invalid Knowledge Base rename request." }, { status: 400 });
  }
  const { id, name } = body as { id?: unknown; name?: unknown };
  if (!isResumeTrack(id) || typeof name !== "string") {
    return NextResponse.json({ error: "Choose a Knowledge Base and enter a valid name." }, { status: 400 });
  }
  try {
    return NextResponse.json({ track: await renameKnowledgeBaseTrack(account.dataScope, id, name) });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not rename the Knowledge Base.";
    const status = error instanceof KnowledgeBaseTrackError ? error.status : 500;
    return NextResponse.json({ error: message }, { status });
  }
}
