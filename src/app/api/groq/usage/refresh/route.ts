import { NextRequest, NextResponse } from "next/server";
import { GroqAllKeysExhaustedError, probeGroqUsage } from "@/lib/groq/client";
import { getAuthenticatedAccount } from "@/lib/session";
import { claimUsageRefreshCooldown } from "@/lib/groq/usage-refresh-cooldown";
import { withSafeApiErrors } from "@/lib/api/safe-handler";

async function post(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!(await claimUsageRefreshCooldown(account.id))) {
    return NextResponse.json(
      { error: "Usage refresh is cooling down. Try again shortly." },
      { status: 429, headers: { "Retry-After": "30", "Cache-Control": "no-store" } }
    );
  }

  try {
    await probeGroqUsage();
    return NextResponse.json({ ok: true }, { headers: { "Cache-Control": "no-store" } });
  } catch (error) {
    if (error instanceof GroqAllKeysExhaustedError) {
      return NextResponse.json(
        { error: "Groq quota is cooling down. Try refreshing later." },
        { status: 429, headers: { "Retry-After": "30", "Cache-Control": "no-store" } }
      );
    }
    return NextResponse.json(
      { error: "Could not refresh Groq usage status." },
      { status: 503, headers: { "Cache-Control": "no-store" } }
    );
  }
}

export const POST = withSafeApiErrors("groq-usage-refresh", post);
