import { NextRequest, NextResponse } from "next/server";
import {
  CareerApplicationValidationError,
  addApplicationEvent,
} from "@/lib/career-intelligence/applications";
import { getAuthenticatedAccount } from "@/lib/session";

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  try {
    const updated = await addApplicationEvent(id, await req.json(), account.dataScope);
    if (!updated) return NextResponse.json({ error: "Application not found." }, { status: 404 });
    return NextResponse.json(updated);
  } catch (error) {
    const status = error instanceof CareerApplicationValidationError ? 400 : 500;
    const message = error instanceof Error ? error.message : "Could not record this application event.";
    return NextResponse.json({ error: message }, { status });
  }
}
