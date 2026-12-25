"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { RefreshCw } from "lucide-react";
import { cn } from "@/lib/utils";
import { GROQ_USAGE_UPDATED_EVENT } from "@/lib/groq/usage-events";
import { errorText, readJsonSafely } from "@/lib/clientError";

interface UsageAggregate {
  model: string;
  totalKeys: number;
  organizationBucketCount: number;
  orgBucketMappingComplete: boolean;
  knownKeys: number;
  snapshotUpdatedAt: number | null;
  rpdResetAt: string | null;
  tpmResetAt: string | null;
  rpdWindowRefreshed: boolean;
  rateLimited: boolean;
  rateLimitedBucketCount: number;
  blockedReason: string | null;
  persistenceWarning: string | null;
  aggregate: {
    limitRequests: number | null;
    remainingRequests: number | null;
    limitTokens: number | null;
    remainingTokens: number | null;
    soonestResetSeconds: number | null;
  };
}

function formatDuration(seconds: number): string {
  if (seconds < 60) return `${Math.ceil(seconds)}s`;
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

function isUsageAggregate(value: unknown): value is UsageAggregate {
  if (value === null || typeof value !== "object") return false;
  const data = value as Record<string, unknown>;
  const aggregate = data.aggregate;
  if (aggregate === null || typeof aggregate !== "object") return false;
  const limits = aggregate as Record<string, unknown>;
  const isNumberOrNull = (item: unknown) => item === null || typeof item === "number";
  return (
    typeof data.model === "string" &&
    typeof data.totalKeys === "number" &&
    typeof data.organizationBucketCount === "number" &&
    typeof data.orgBucketMappingComplete === "boolean" &&
    typeof data.knownKeys === "number" &&
    (data.snapshotUpdatedAt === null || typeof data.snapshotUpdatedAt === "number") &&
    (data.rpdResetAt === null ||
      (typeof data.rpdResetAt === "string" && Number.isFinite(Date.parse(data.rpdResetAt)))) &&
    (data.tpmResetAt === null ||
      (typeof data.tpmResetAt === "string" && Number.isFinite(Date.parse(data.tpmResetAt)))) &&
    typeof data.rpdWindowRefreshed === "boolean" &&
    typeof data.rateLimited === "boolean" &&
    typeof data.rateLimitedBucketCount === "number" &&
    (data.blockedReason === null || typeof data.blockedReason === "string") &&
    (data.persistenceWarning === null || typeof data.persistenceWarning === "string") &&
    isNumberOrNull(limits.limitRequests) &&
    isNumberOrNull(limits.remainingRequests) &&
    isNumberOrNull(limits.limitTokens) &&
    isNumberOrNull(limits.remainingTokens) &&
    isNumberOrNull(limits.soonestResetSeconds)
  );
}

function formatAge(timestamp: number): string {
  const seconds = Math.max(0, Math.floor((Date.now() - timestamp) / 1000));
  if (seconds < 60) return `${seconds}s ago`;
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) return `${minutes}m ago`;
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m ago`;
}

function formatResetCountdown(timestamp: string | null, now: number): string | null {
  if (!timestamp) return null;
  const resetAt = Date.parse(timestamp);
  if (!Number.isFinite(resetAt) || resetAt <= now) return null;
  const time = new Intl.DateTimeFormat("en-IN", {
    timeZone: "Asia/Kolkata",
    hour: "numeric",
    minute: "2-digit",
  }).format(resetAt);
  return `${formatDuration(Math.ceil((resetAt - now) / 1000))} (${time} IST)`;
}

/**
 * Shows the latest Groq response-header snapshot without counting keys as
 * independent quotas.
 */
export function GroqUsageRing() {
  const [data, setData] = useState<UsageAggregate | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [refreshError, setRefreshError] = useState<string | null>(null);
  const [refreshCooldownUntil, setRefreshCooldownUntil] = useState(0);
  const [now, setNow] = useState(() => Date.now());
  const requestInFlight = useRef<Promise<void> | null>(null);
  const mounted = useRef(false);

  const loadSnapshot = useCallback(async (refreshAfterCurrent = false) => {
    if (requestInFlight.current) {
      await requestInFlight.current;
      if (!refreshAfterCurrent) return;
    }
    const request = (async () => {
      try {
        const response = await fetch("/api/groq-status", { cache: "no-store" });
        const result: unknown = await readJsonSafely<unknown>(response);
        if (!isUsageAggregate(result)) throw new Error("Usage status response was invalid.");
        if (mounted.current) {
          setData(result);
          setLoadError(null);
        }
      } catch (error) {
        if (mounted.current) {
          setLoadError(errorText(error, "Could not refresh Groq usage status."));
        }
      }
    })();
    requestInFlight.current = request;
    try {
      await request;
    } finally {
      if (requestInFlight.current === request) requestInFlight.current = null;
    }
  }, []);

  useEffect(() => {
    mounted.current = true;
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void loadSnapshot();
    };
    const refreshAfterGroqCall = () => void loadSnapshot(true);
    void loadSnapshot();
    const interval = setInterval(() => void loadSnapshot(), 15_000);
    const clock = setInterval(() => setNow(Date.now()), 1_000);
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener(GROQ_USAGE_UPDATED_EVENT, refreshAfterGroqCall);
    return () => {
      mounted.current = false;
      clearInterval(interval);
      clearInterval(clock);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener(GROQ_USAGE_UPDATED_EVENT, refreshAfterGroqCall);
    };
  }, [loadSnapshot]);

  async function refreshUsage() {
    if (refreshing || now < refreshCooldownUntil) return;
    setRefreshing(true);
    setRefreshError(null);
    setRefreshCooldownUntil(Date.now() + 30_000);
    try {
      const response = await fetch("/api/groq/usage/refresh", { method: "POST" });
      if (!response.ok) {
        if (response.status === 429) {
          const retryAfter = Number(response.headers.get("Retry-After"));
          if (Number.isFinite(retryAfter) && retryAfter > 0) {
            setRefreshCooldownUntil(Date.now() + retryAfter * 1000);
          }
          setRefreshError("Usage refresh is cooling down. Try again shortly.");
        } else {
          try {
            await readJsonSafely<unknown>(response);
          } catch (error) {
            setRefreshError(errorText(error, "Could not refresh Groq usage status."));
          }
        }
      } else {
        await readJsonSafely<unknown>(response);
      }
      await loadSnapshot(true);
    } catch (error) {
      setRefreshError(errorText(error, "Could not refresh Groq usage status."));
    } finally {
      setRefreshing(false);
    }
  }

  const { limitRequests, remainingRequests, limitTokens, remainingTokens, soonestResetSeconds } =
    data?.aggregate ?? {
      limitRequests: null,
      remainingRequests: null,
      limitTokens: null,
      remainingTokens: null,
      soonestResetSeconds: null,
    };
  const hasRequestData = limitRequests !== null && remainingRequests !== null && limitRequests > 0;
  const used = hasRequestData ? limitRequests - remainingRequests : 0;
  const pct = hasRequestData ? Math.min(100, Math.round((used / limitRequests) * 100)) : 0;
  const tone = !data ? "muted" : pct >= 90 ? "danger" : pct >= 70 ? "warn" : "ok";
  const statusLabel = loadError ?? (data ? "Groq usage details" : "Loading Groq usage");

  return (
    <section className={cn("workspace-nav-usage", detailsOpen && "is-open")} aria-label="Groq usage status">
      <button
        type="button"
        className="workspace-nav-usage-trigger"
        aria-label={detailsOpen ? "Hide Groq usage details" : "Show Groq usage details"}
        aria-expanded={detailsOpen}
        title={statusLabel}
        onClick={() => setDetailsOpen((open) => !open)}
      >
        <RingSvg pct={pct} tone={tone} />
        <span className="workspace-nav-usage-trigger-label">Groq</span>
      </button>
      <div className="workspace-nav-usage-details workspace-nav-usage-popover">
        <div className="workspace-nav-usage-heading">
          <RingSvg pct={pct} tone={tone} />
          <strong>Groq usage</strong>
          <button
            type="button"
            className="workspace-nav-usage-refresh"
            aria-label="Refresh Groq usage"
            title={now < refreshCooldownUntil
              ? `Refresh available in ${formatDuration(Math.ceil((refreshCooldownUntil - now) / 1000))}`
              : "Refresh usage"}
            disabled={refreshing || now < refreshCooldownUntil}
            onClick={() => void refreshUsage()}
          >
            <RefreshCw aria-hidden="true" className={refreshing ? "animate-spin" : undefined} />
          </button>
        </div>
        {data ? (
          <>
            <p className="workspace-nav-usage-metric">
              <span>Requests</span>
              <strong>
                {hasRequestData
                  ? `${remainingRequests.toLocaleString()} / ${limitRequests.toLocaleString()} RPD remaining`
                  : "RPD snapshot unavailable"}
              </strong>
            </p>
            <p className="workspace-nav-usage-copy" role="status">
              {data.rpdWindowRefreshed || (data.rpdResetAt !== null && Date.parse(data.rpdResetAt) <= now)
                ? "Window refreshed — ready"
                : data.rpdResetAt
                  ? `RPD resets in ${formatResetCountdown(data.rpdResetAt, now)}`
                  : "RPD refresh time unavailable"}
            </p>
            <p className="workspace-nav-usage-metric">
              <span>Tokens</span>
              <strong>
                {limitTokens !== null && remainingTokens !== null
                  ? `${remainingTokens.toLocaleString()} / ${limitTokens.toLocaleString()} TPM remaining`
                  : "TPM limit not reported"}
              </strong>
            </p>
            {data.tpmResetAt && (
              <p className="workspace-nav-usage-copy">
                TPM refreshes in {formatResetCountdown(data.tpmResetAt, now) ?? "now"}
              </p>
            )}
            <p className="workspace-nav-usage-copy">
              Model snapshot: <strong>{data.model}</strong>
              {data.snapshotUpdatedAt !== null ? ` · ${formatAge(data.snapshotUpdatedAt)}` : " · not available yet"}
            </p>
            <p className="workspace-nav-usage-copy">
              {data.orgBucketMappingComplete
                ? `Key pool: ${data.totalKeys} keys across ${data.organizationBucketCount} quota bucket(s)`
                : `Key pool: ${data.totalKeys} keys; unmapped keys share one fallback quota pool`}
            </p>
            {(data.rateLimited || data.rateLimitedBucketCount > 0 || soonestResetSeconds !== null) && (
              <p className="workspace-nav-usage-copy">
                {data.rateLimited
                  ? `Rate limited${data.blockedReason ? ` (${data.blockedReason})` : ""}`
                  : `${data.rateLimitedBucketCount} quota bucket(s) cooling down`}
                {soonestResetSeconds !== null ? ` · retry in ${formatDuration(soonestResetSeconds)}` : ""}
              </p>
            )}
            {refreshError && (
              <p role="alert" className="workspace-nav-usage-warning">
                {refreshError}
              </p>
            )}
            {(data.persistenceWarning || loadError) && (
              <p role="alert" className="workspace-nav-usage-warning">
                {data.persistenceWarning ?? loadError}
              </p>
            )}
          </>
        ) : (
          <p
            role={loadError ? "alert" : undefined}
            className={loadError ? "workspace-nav-usage-warning" : "workspace-nav-usage-copy"}
          >
            {loadError ?? "Loading Groq usage status…"}
          </p>
        )}
      </div>
    </section>
  );
}

function RingSvg({ pct, tone }: { pct: number; tone: "ok" | "warn" | "danger" | "muted" }) {
  const size = 36;
  const stroke = 4;
  const r = (size - stroke) / 2;
  const circumference = 2 * Math.PI * r;
  const offset = circumference * (1 - pct / 100);
  const colorClass =
    tone === "danger"
      ? "text-destructive"
      : tone === "warn"
        ? "text-primary"
        : tone === "ok"
          ? "text-primary"
          : "text-muted-foreground";

  return (
    <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="shrink-0 -rotate-90">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" strokeWidth={stroke} className="stroke-muted" />
      {pct > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={r}
          fill="none"
          strokeWidth={stroke}
          strokeLinecap="round"
          strokeDasharray={circumference}
          strokeDashoffset={offset}
          className={cn("transition-[stroke-dashoffset] duration-500", colorClass)}
          stroke="currentColor"
        />
      )}
      <text
        x={size / 2}
        y={size / 2}
        textAnchor="middle"
        dominantBaseline="central"
        className="fill-foreground"
        style={{ fontSize: 9, fontWeight: 600, transform: `rotate(90deg)`, transformOrigin: "center" }}
      >
        {pct}%
      </text>
    </svg>
  );
}
