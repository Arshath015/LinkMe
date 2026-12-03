import { NextRequest, NextResponse } from "next/server";
import { listHistory } from "@/lib/store";
import { getAuthenticatedAccount } from "@/lib/session";

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const history = await listHistory(50, account.dataScope);
  return NextResponse.json(history);
}
