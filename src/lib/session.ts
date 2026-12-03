import "server-only";
import type { NextRequest } from "next/server";
import { getAccountBySession } from "@/lib/accounts";
import { SESSION_COOKIE_NAME, verifySessionToken } from "@/lib/auth";

export async function getAuthenticatedAccount(req: NextRequest) {
  const claims = await verifySessionToken(req.cookies.get(SESSION_COOKIE_NAME)?.value);
  if (!claims) return null;
  const account = await getAccountBySession(claims.userId, claims.emailHash);
  if (!account || account.dataScope !== claims.dataScope) return null;
  return account;
}
