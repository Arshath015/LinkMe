"use client";

import { useEffect, useState } from "react";
import { cn } from "@/lib/utils";

interface UsageAggregate {
  model: string;
  totalKeys: number;
  organizationBucketCount: number;
  orgBucketMappingComplete: boolean;
  knownKeys: number;
  snapshotUpdatedAt: number | null;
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

/**
 * Shows the latest Groq response-header snapshot without counting keys as
 * independent quotas.
 */
export function GroqUsageRing() {
  const [data, setData] = useState<UsageAggregate | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [detailsOpen, setDetailsOpen] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let requestInFlight = false;
    async function load() {
      if (requestInFlight) return;
      requestInFlight = true;
      try {
        const response = await fetch("/api/groq-status", { cache: "no-store" });
        if (!response.ok) throw new Error("Usage status request failed.");
        const result: unknown = await response.json();
        if (!isUsageAggregate(result)) throw new Error("Usage status response was invalid.");
        if (!cancelled) {
          setData(result);
          setLoadError(null);
        }
      } catch {
        if (!cancelled) setLoadError("Could not refresh Groq usage status.");
      } finally {
        requestInFlight = false;
      }
    }
    const refreshWhenVisible = () => {
      if (document.visibilityState === "visible") void load();
    };
    void load();
    const interval = setInterval(() => void load(), 15_000);
    window.addEventListener("focus", refreshWhenVisible);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    return () => {
      cancelled = true;
      clearInterval(interval);
      window.removeEventListener("focus", refreshWhenVisible);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
    };
  }, []);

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
      <div className="workspace-nav-usage-details">
        <div className="workspace-nav-usage-heading">
          <RingSvg pct={pct} tone={tone} />
          <strong>Groq usage</strong>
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
            <p className="workspace-nav-usage-metric">
              <span>Tokens</span>
              <strong>
                {limitTokens !== null && remainingTokens !== null
                  ? `${remainingTokens.toLocaleString()} / ${limitTokens.toLocaleString()} TPM remaining`
                  : "TPM limit not reported"}
              </strong>
            </p>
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
