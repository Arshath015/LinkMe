import { NextRequest, NextResponse } from "next/server";
import { getAccountPreferences, setAutoIncludeTransferableSkills } from "@/lib/account-preferences";
import { getAuthenticatedAccount } from "@/lib/session";

function isPreferencesInput(value: unknown): value is { autoIncludeTransferableSkills: boolean } {
  return (
    value !== null &&
    typeof value === "object" &&
    !Array.isArray(value) &&
    typeof (value as Record<string, unknown>).autoIncludeTransferableSkills === "boolean"
  );
}

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    return NextResponse.json(await getAccountPreferences(account.dataScope), {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load account preferences.";
    return NextResponse.json({ error: message }, { status: 500 });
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
  if (!isPreferencesInput(body)) {
    return NextResponse.json({ error: "A valid transferable-skills preference is required." }, { status: 400 });
  }
  try {
    const preferences = await setAutoIncludeTransferableSkills(account.dataScope, body.autoIncludeTransferableSkills);
    return NextResponse.json(preferences, {
      headers: { "Cache-Control": "no-store, max-age=0" },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save account preferences.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
