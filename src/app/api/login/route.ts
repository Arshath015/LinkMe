import { NextRequest, NextResponse } from "next/server";
import { createSessionToken, SESSION_COOKIE_NAME, SESSION_DURATION_MS } from "@/lib/auth";
import { emailHash, verifyAccountPassword } from "@/lib/accounts";
import { clientIp, rateLimit, TOO_MANY_REQUESTS } from "@/lib/rate-limit";
import { withSafeApiErrors } from "@/lib/api/safe-handler";

async function post(req: NextRequest) {
  if (process.env.NODE_ENV === "production" && !process.env.AUTH_SECRET) {
    return NextResponse.json({ ok: false, error: "Account sessions are not configured. Set AUTH_SECRET." }, { status: 503 });
  }
  if (!rateLimit(`login:${clientIp(req.headers)}`, 20, 10 * 60 * 1000)) {
    return NextResponse.json({ ok: false, error: TOO_MANY_REQUESTS }, { status: 429 });
  }
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ ok: false, error: "Request body must be valid JSON." }, { status: 400 });
  }
  if (!body || typeof body !== "object") {
    return NextResponse.json({ ok: false, error: "Email and password are required." }, { status: 400 });
  }
  const { email, password } = body as { email?: unknown; password?: unknown };
  if (
    typeof email !== "string" ||
    typeof password !== "string" ||
    !email.trim() ||
    email.trim().length > 254 ||
    password.length === 0 ||
    password.length > 256
  ) {
    return NextResponse.json({ ok: false, error: "Email and password are required." }, { status: 400 });
  }

  const account = await verifyAccountPassword(email, password);
  if (!account) {
    return NextResponse.json({ ok: false, error: "Invalid email or password." }, { status: 401 });
  }

  const token = await createSessionToken({
    userId: account.id,
    emailHash: emailHash(account.email),
    dataScope: account.dataScope,
  });
  const res = NextResponse.json({ ok: true });
  res.cookies.set(SESSION_COOKIE_NAME, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    maxAge: SESSION_DURATION_MS / 1000,
    path: "/",
  });
  return res;
}

export const POST = withSafeApiErrors("login", post);
