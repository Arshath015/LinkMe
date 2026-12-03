import { NextRequest, NextResponse } from "next/server";
import { verifySessionToken, SESSION_COOKIE_NAME } from "@/lib/auth";

export const config = {
  // Next.js assets and both app icon formats must load before authentication.
  // Gating the hot-reload socket also causes a reload loop during development.
  matcher: ["/((?!_next/|favicon\\.ico|icon\\.png).*)"],
};

export async function proxy(req: NextRequest) {
  const { pathname } = req.nextUrl;
  if (
    pathname === "/login" ||
    pathname === "/signup" ||
    pathname === "/api/login" ||
    pathname === "/api/signup" ||
    pathname === "/api/demo-login" ||
    pathname === "/api/logout"
  ) {
    return NextResponse.next();
  }

  const claims = await verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (claims) return NextResponse.next();

  if (pathname.startsWith("/api/")) {
    return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  }
  const loginUrl = new URL("/login", req.url);
  loginUrl.searchParams.set("next", pathname);
  const res = NextResponse.redirect(loginUrl);
  // Clear an expired/invalid cookie so the browser doesn't keep sending it.
  res.cookies.delete(SESSION_COOKIE_NAME);
  return res;
}
