import { NextRequest, NextResponse } from "next/server";
import { publicAccount } from "@/lib/accounts";
import { getAuthenticatedAccount } from "@/lib/session";

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  return NextResponse.json({ account: publicAccount(account), dataScope: account.dataScope });
}
