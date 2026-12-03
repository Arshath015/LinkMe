import { NextRequest, NextResponse } from "next/server";
import {
  CareerApplicationValidationError,
  deleteApplication,
  getApplication,
  updateApplication,
} from "@/lib/career-intelligence/applications";
import { getAuthenticatedAccount } from "@/lib/session";

type RouteContext = { params: Promise<{ id: string }> };

export async function GET(req: NextRequest, { params }: RouteContext) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  try {
    const application = await getApplication(id, account.dataScope);
    if (!application) return NextResponse.json({ error: "Application not found." }, { status: 404 });
    return NextResponse.json(application);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load the application.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PATCH(req: NextRequest, { params }: RouteContext) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  try {
    const updated = await updateApplication(id, await req.json(), account.dataScope);
    if (!updated) return NextResponse.json({ error: "Application not found." }, { status: 404 });
    return NextResponse.json(updated);
  } catch (error) {
    const status = error instanceof CareerApplicationValidationError ? 400 : 500;
    const message = error instanceof Error ? error.message : "Could not update the application.";
    return NextResponse.json({ error: message }, { status });
  }
}

export async function DELETE(req: NextRequest, { params }: RouteContext) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id } = await params;
  try {
    if (!(await deleteApplication(id, account.dataScope))) {
      return NextResponse.json({ error: "Application not found." }, { status: 404 });
    }
    return NextResponse.json({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete the application.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
