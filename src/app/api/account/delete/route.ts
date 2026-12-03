import { NextRequest, NextResponse } from "next/server";
import { deleteAccount } from "@/lib/accounts";
import { SESSION_COOKIE_NAME } from "@/lib/auth";
import { getAuthenticatedAccount } from "@/lib/session";

export async function POST(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });

  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Confirmation is required." }, { status: 400 });
  }

  if (
    !body ||
    typeof body !== "object" ||
    Array.isArray(body) ||
    (body as { confirmation?: unknown }).confirmation !== account.email
  ) {
    return NextResponse.json({ error: "Enter your email exactly to confirm account deletion." }, { status: 400 });
  }

  try {
    await deleteAccount(account);
    const response = NextResponse.json({ ok: true });
    response.cookies.delete(SESSION_COOKIE_NAME);
    return response;
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not delete the account.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
