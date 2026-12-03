import { NextRequest, NextResponse } from "next/server";
import {
  getGenerationVersion,
  restoreGenerationVersion,
} from "@/lib/store";
import { getAuthenticatedAccount } from "@/lib/session";

function parseVersion(value: string): number | null {
  const version = Number(value);
  return Number.isSafeInteger(version) && version > 0 ? version : null;
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; version: string }> }
) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id, version: versionValue } = await params;
  const versionNumber = parseVersion(versionValue);
  if (versionNumber === null) return NextResponse.json({ error: "Invalid resume version." }, { status: 400 });
  try {
    const snapshot = await getGenerationVersion(id, versionNumber, account.dataScope);
    if (!snapshot) return NextResponse.json({ error: "Resume version not found." }, { status: 404 });
    return NextResponse.json(snapshot);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load this resume version.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string; version: string }> }
) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id, version: versionValue } = await params;
  const versionNumber = parseVersion(versionValue);
  if (versionNumber === null) return NextResponse.json({ error: "Invalid resume version." }, { status: 400 });
  try {
    const restored = await restoreGenerationVersion(id, versionNumber, account.dataScope);
    if (!restored) return NextResponse.json({ error: "Resume version not found." }, { status: 404 });
    return NextResponse.json(restored);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not restore this resume version.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
