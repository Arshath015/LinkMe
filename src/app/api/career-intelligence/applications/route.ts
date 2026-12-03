import { NextRequest, NextResponse } from "next/server";
import {
  CareerApplicationValidationError,
  createApplication,
  listApplications,
} from "@/lib/career-intelligence/applications";
import { getGenerationVersion } from "@/lib/store";
import { getAuthenticatedAccount } from "@/lib/session";

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    return NextResponse.json(await listApplications(account.dataScope));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load applications.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "Application details are required." }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    if (typeof input.generationId !== "string" || typeof input.versionNumber !== "number") {
      return NextResponse.json({ error: "Select a saved resume version." }, { status: 400 });
    }
    if (
      !/^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i.test(input.generationId) ||
      !Number.isSafeInteger(input.versionNumber) ||
      input.versionNumber < 1
    ) {
      return NextResponse.json({ error: "Select a valid saved resume version." }, { status: 400 });
    }
    const version = await getGenerationVersion(input.generationId, input.versionNumber, account.dataScope);
    if (!version) return NextResponse.json({ error: "The selected resume version was not found." }, { status: 404 });
    const application = await createApplication(input, version, account.dataScope);
    return NextResponse.json(application, { status: 201 });
  } catch (error) {
    const status = error instanceof CareerApplicationValidationError ? 400 : 500;
    const message = error instanceof Error ? error.message : "Could not create the application.";
    return NextResponse.json({ error: message }, { status });
  }
}
