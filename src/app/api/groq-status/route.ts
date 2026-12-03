import { NextRequest, NextResponse } from "next/server";
import { env } from "@/lib/env.server";
import { availability, latestUsageForModel, readUsage } from "@/lib/groq/usage";
import { getAuthenticatedAccount } from "@/lib/session";

/**
 * Report the newest response-header snapshot for the active model. Groq limits
 * are organization-wide, so configured API keys do not multiply the quota.
 */
export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const totalKeys = env.groqApiKeys.length;
  const usage = await readUsage();
  const model = usage.lastModel ?? env.groqModel;
  const now = Date.now();

  const keys = Array.from({ length: totalKeys }, (_, keyIndex) => usage.get(model, keyIndex));
  const knownKeys = keys.filter((key) => key !== undefined).length;
  const latest = latestUsageForModel(keys);
  const currentAvailability = availability(latest, now);
  const remainingRequests =
    currentAvailability.requests === null ? null : Math.floor(currentAvailability.requests);
  const remainingTokens =
    currentAvailability.tokens === null ? null : Math.floor(currentAvailability.tokens);
  const rateLimited = Boolean(
    latest &&
      latest.status === "rate_limited" &&
      ((latest.retryAfterSeconds !== null &&
        now < latest.updatedAt + latest.retryAfterSeconds * 1000) ||
        (remainingRequests !== null && remainingRequests < 1) ||
        (remainingTokens !== null && remainingTokens < 1))
  );

  return NextResponse.json({
    model,
    totalKeys,
    knownKeys,
    snapshotUpdatedAt: latest?.updatedAt ?? null,
    rateLimited,
    blockedReason: rateLimited ? latest?.reason ?? null : null,
    persistenceWarning: usage.persistenceWarning,
    aggregate: {
      limitRequests: latest?.limitRequests ?? null,
      remainingRequests,
      limitTokens: latest?.limitTokens ?? null,
      remainingTokens,
      soonestResetSeconds:
        rateLimited && latest?.retryAfterSeconds != null
          ? Math.max(0, (latest.updatedAt + latest.retryAfterSeconds * 1000 - now) / 1000)
          : null,
    },
  }, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
