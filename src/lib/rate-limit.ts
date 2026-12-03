/**
 * Best-effort sliding-window limiter. It lives in one server instance's memory,
 * so it slows down abuse but is not a hard global quota.
 */
const hits = new Map<string, number[]>();

export function rateLimit(key: string, limit: number, windowMs: number, now = Date.now()): boolean {
  const recent = (hits.get(key) ?? []).filter((time) => now - time < windowMs);
  const allowed = recent.length < limit;
  if (allowed) recent.push(now);
  if (hits.size > 5000) hits.clear();
  hits.set(key, recent);
  return allowed;
}

export function clientIp(headers: Headers): string {
  return headers.get("x-real-ip") || headers.get("x-forwarded-for")?.split(",")[0]?.trim() || "local";
}

export const TOO_MANY_REQUESTS = "Too many requests. Wait a few minutes and try again.";
