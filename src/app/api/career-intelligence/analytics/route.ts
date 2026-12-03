import { NextRequest, NextResponse } from "next/server";
import { calculateCareerAnalytics } from "@/lib/career-intelligence/analytics";
import { listApplications } from "@/lib/career-intelligence/applications";
import { getAuthenticatedAccount } from "@/lib/session";

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    return NextResponse.json(calculateCareerAnalytics(await listApplications(account.dataScope)));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not calculate career analytics.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
