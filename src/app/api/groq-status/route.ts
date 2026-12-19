import { NextRequest, NextResponse } from "next/server";
import { env } from "@/lib/env.server";
import { availability, latestUsageForModel, readUsage } from "@/lib/groq/usage";
import { getAuthenticatedAccount } from "@/lib/session";
import { withSafeApiErrors } from "@/lib/api/safe-handler";

/**
 * Report the newest response-header snapshot for the active model. Groq limits
 * are organization-wide, so configured API keys do not multiply the quota.
 */
async function get(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const keyEntries = env.groqApiKeyEntries;
  const totalKeys = keyEntries.length;
  const usage = await readUsage();
  const model = usage.lastModel ?? env.groqModel;
  const now = Date.now();

  const buckets = new Map<string, ReturnType<typeof usage.get>[]>();
  keyEntries.forEach(({ orgBucket }, keyIndex) => {
    const bucketEntries = buckets.get(orgBucket) ?? [];
    bucketEntries.push(usage.get(model, keyIndex));
    buckets.set(orgBucket, bucketEntries);
  });
  const bucketSnapshots = [...buckets].map(([orgBucket, entries]) => {
    const latest = latestUsageForModel(entries);
    const available = availability(latest, now);
    const cooldownUntil = usage.rateLimitedUntil(model, orgBucket) ?? 0;
    const rateLimited = cooldownUntil > now || Boolean(
      latest &&
      latest.status === "rate_limited" &&
      ((latest.retryAfterSeconds !== null &&
        now < latest.updatedAt + latest.retryAfterSeconds * 1000) ||
        (available.requests !== null && available.requests < 1) ||
        (available.tokens !== null && available.tokens < 1))
    );
    return { latest, available, rateLimited, cooldownUntil };
  });
  const latest = latestUsageForModel(bucketSnapshots.map(({ latest }) => latest));
  const currentAvailability = availability(latest, now);
  const remainingRequests =
    currentAvailability.requests === null ? null : Math.floor(currentAvailability.requests);
  const remainingTokens =
    currentAvailability.tokens === null ? null : Math.floor(currentAvailability.tokens);
  const rateLimitedBucketCount = bucketSnapshots.filter(({ rateLimited }) => rateLimited).length;
  const rateLimited = bucketSnapshots.length > 0 && rateLimitedBucketCount === bucketSnapshots.length;
  const knownKeys = keyEntries.reduce(
    (count, _, keyIndex) => count + (usage.get(model, keyIndex) ? 1 : 0),
    0
  );
  const blockedReason = rateLimited
    ? bucketSnapshots.find(({ rateLimited: isLimited }) => isLimited)?.latest?.reason ?? null
    : null;
  const soonestResetSeconds = bucketSnapshots
    .filter(({ rateLimited }) => rateLimited)
    .map(({ cooldownUntil, latest: bucketLatest }) => {
      const retryAt = cooldownUntil || (
        bucketLatest?.retryAfterSeconds !== null && bucketLatest?.retryAfterSeconds !== undefined
          ? bucketLatest.updatedAt + bucketLatest.retryAfterSeconds * 1000
          : now + 10_000
      );
      return Math.max(0, (retryAt - now) / 1000);
    })
    .sort((a, b) => a - b)[0] ?? null;

  return NextResponse.json({
    model,
    totalKeys,
    organizationBucketCount: buckets.size,
    orgBucketMappingComplete: keyEntries.length > 0 && keyEntries.every(({ orgBucketConfigured }) => orgBucketConfigured),
    knownKeys,
    snapshotUpdatedAt: latest?.updatedAt ?? null,
    rateLimited,
    rateLimitedBucketCount,
    blockedReason,
    persistenceWarning: usage.persistenceWarning,
    rpdResetAt: latest?.rpdResetAt ?? null,
    tpmResetAt: latest?.tpmResetAt ?? null,
    rpdWindowRefreshed: Boolean(
      latest?.rpdResetAt && Number.isFinite(Date.parse(latest.rpdResetAt)) && now >= Date.parse(latest.rpdResetAt)
    ),
    aggregate: {
      limitRequests: latest?.limitRequests ?? null,
      remainingRequests,
      limitTokens: latest?.limitTokens ?? null,
      remainingTokens,
      soonestResetSeconds,
    },
  }, {
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}

export const GET = withSafeApiErrors("groq-status", get);
