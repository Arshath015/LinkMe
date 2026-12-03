import { NextRequest, NextResponse } from "next/server";
import { emailHash } from "@/lib/accounts";
import { createSessionToken, SESSION_COOKIE_NAME, SESSION_DURATION_MS } from "@/lib/auth";
import { createDemoAccount } from "@/lib/demo/account";
import { env } from "@/lib/env.server";
import { clientIp, rateLimit, TOO_MANY_REQUESTS } from "@/lib/rate-limit";

export const maxDuration = 60;

export async function POST(req: NextRequest) {
  if (process.env.DEMO_LOGIN === "false") {
    return NextResponse.json({ ok: false, error: "The demo is turned off." }, { status: 404 });
  }
  if (process.env.NODE_ENV === "production" && (!env.blobToken || !process.env.AUTH_SECRET)) {
    return NextResponse.json({ ok: false, error: "Account storage is not configured." }, { status: 503 });
  }
  if (!rateLimit(`demo:${clientIp(req.headers)}`, 10, 60 * 60 * 1000)) {
    return NextResponse.json({ ok: false, error: TOO_MANY_REQUESTS }, { status: 429 });
  }
  try {
    const account = await createDemoAccount();
    const token = await createSessionToken({
      userId: account.id,
      emailHash: emailHash(account.email),
      dataScope: account.dataScope,
    });
    const response = NextResponse.json({ ok: true });
    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: SESSION_DURATION_MS / 1000,
      path: "/",
    });
    return response;
  } catch (error) {
    console.error("demo login failed", error);
    return NextResponse.json({ ok: false, error: "The demo could not be started. Please try again." }, { status: 500 });
  }
}
