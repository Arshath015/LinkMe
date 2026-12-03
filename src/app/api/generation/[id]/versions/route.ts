import { NextRequest, NextResponse } from "next/server";
import { getGeneration, listGenerationVersions } from "@/lib/store";
import { getAuthenticatedAccount } from "@/lib/session";

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  try {
    if (!(await getGeneration(id, account.dataScope))) {
      return NextResponse.json({ error: "Not found." }, { status: 404 });
    }
    return NextResponse.json(await listGenerationVersions(id, account.dataScope));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load resume history.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
