"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from "react";
import Link from "next/link";
import {
  Activity,
  ArrowUpRight,
  Briefcase,
  CalendarDays,
  CheckCircle2,
  Clock3,
  FileText,
  Gauge,
  LoaderCircle,
  MessageSquareText,
  Pencil,
  Plus,
  RefreshCw,
  Send,
  Sparkles,
  Trash2,
  TrendingUp,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { WorkspaceHeader, WorkspaceNavigation } from "@/components/app/workspace-navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { errorText, readApi } from "@/lib/clientError";
import { applicationPrefillFromResume, type ApplicationPrefill } from "@/lib/career-intelligence/prefill";
import {
  careerResumeKey,
  dismissCareerResumeOption,
  filterDismissedCareerResumeOptions,
  unaddedCareerResumeOptions,
} from "@/lib/career-intelligence/resumes";
import {
  APPLICATION_STATUSES,
  CAREER_EVENT_TYPES,
  type ApplicationStatus,
  type CareerAnalytics,
  type CareerApplication,
  type CareerEventType,
  type CareerRecommendation,
  type CareerResumeOption,
  type CareerResumeOptionsResponse,
  type CreateCareerEventInput,
} from "@/lib/career-intelligence/types";
import type { GenerationVersionSnapshot } from "@/lib/store";

type ApplicationForm = {
  company: string;
  jobTitle: string;
  jobDescription: string;
  applicationDate: string;
  source: string;
  applicationUrl: string;
  status: ApplicationStatus;
  notes: string;
  resumeKey: string;
  statusDate: string;
};

type EventForm = {
  type: Exclude<CareerEventType, "status-change">;
  occurredAt: string;
  title: string;
  details: string;
};

const EMPTY_ANALYTICS: CareerAnalytics = {
  totalApplications: 0,
  submittedApplications: 0,
  responseCount: 0,
  interviewCount: 0,
  rejectionCount: 0,
  offers: 0,
  responseRate: 0,
  interviewRate: 0,
  rejectionRate: 0,
  statusDistribution: APPLICATION_STATUSES.map((status) => ({ status, count: 0 })),
  roleCategories: [],
  activity: [],
  performance: [],
  recommendations: [],
  metricsNote: "Counts are recorded outcomes. Rates are calculated from submitted applications; saved-only entries are excluded.",
};

const EVENT_LABELS: Record<Exclude<CareerEventType, "status-change">, string> = {
  assessment: "Assessment",
  interview: "Interview",
  offer: "Offer",
  rejection: "Rejection",
  withdrawal: "Withdrawal",
  note: "Note",
  other: "Other",
};

const JOB_SOURCE_OPTIONS = ["LinkedIn", "Indeed", "Official Job Portal"] as const;

function today() {
  const date = new Date();
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

function emptyApplicationForm(resumeKey = ""): ApplicationForm {
  return {
    company: "",
    jobTitle: "",
    jobDescription: "",
    applicationDate: today(),
    source: "LinkedIn",
    applicationUrl: "",
    status: "Saved",
    notes: "",
    resumeKey,
    statusDate: today(),
  };
}

function emptyEventForm(): EventForm {
  return { type: "interview", occurredAt: today(), title: "", details: "" };
}

function displayDate(value: string) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? new Date(`${value}T00:00:00.000Z`)
    : new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeZone: "UTC" }).format(date);
}

function displayDateTime(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

function trackLabel(track: string) {
  return track.split("-").map((part) => part.charAt(0).toUpperCase() + part.slice(1)).join(" ");
}

function canonicalJobSource(value: string) {
  const source = value.trim();
  return JOB_SOURCE_OPTIONS.find((option) => option.toLowerCase() === source.toLowerCase()) ?? source;
}

function statusTone(status: ApplicationStatus) {
  if (status === "Offer") return "border-emerald-400/30 bg-emerald-400/10 text-emerald-300";
  if (status === "Interview" || status === "Assessment") return "border-primary/30 bg-primary/10 text-primary";
  if (status === "Rejected" || status === "Withdrawn") return "border-rose-400/30 bg-rose-400/10 text-rose-300";
  if (status === "Applied") return "border-accent/40 bg-accent/20 text-foreground";
  return "border-slate-400/30 bg-slate-400/10 text-slate-300";
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  const data = await readApi<T>(response);
  if (!response.ok) throw new Error("The request could not be completed.");
  return data;
}

async function fetchCareerDashboard() {
  const [applications, resumeOptions, analytics] = await Promise.all([
    requestJson<CareerApplication[]>("/api/career-intelligence/applications"),
    requestJson<CareerResumeOptionsResponse>("/api/career-intelligence/resume-options"),
    requestJson<CareerAnalytics>("/api/career-intelligence/analytics"),
  ]);
  if (
    !Array.isArray(applications) ||
    !Array.isArray(resumeOptions.resumeOptions) ||
    !Array.isArray(resumeOptions.dismissedResumeIds) ||
    !Number.isInteger(resumeOptions.dismissedCount)
  ) {
    throw new Error("Career Intelligence returned an invalid response.");
  }
  return {
    applications,
    resumeOptions: resumeOptions.resumeOptions,
    dismissedResumeIds: resumeOptions.dismissedResumeIds,
    dismissedCount: resumeOptions.dismissedCount,
    analytics,
  };
}

export function CareerIntelligence() {
  const [applications, setApplications] = useState<CareerApplication[]>([]);
  const [resumeOptions, setResumeOptions] = useState<CareerResumeOption[]>([]);
  const [analytics, setAnalytics] = useState<CareerAnalytics>(EMPTY_ANALYTICS);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<"All" | ApplicationStatus>("All");
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [formOpen, setFormOpen] = useState(false);
  const [unaddedResumesOpen, setUnaddedResumesOpen] = useState(false);
  const [dismissedResumeKeys, setDismissedResumeKeys] = useState<string[]>([]);
  const [dismissedCount, setDismissedCount] = useState(0);
  const [updatingDismissals, setUpdatingDismissals] = useState(false);
  const [editingApplication, setEditingApplication] = useState<CareerApplication | null>(null);
  const [form, setForm] = useState<ApplicationForm>(emptyApplicationForm());
  const [addingCustomJobSource, setAddingCustomJobSource] = useState(false);
  const [customJobSource, setCustomJobSource] = useState("");
  const [customJobSources, setCustomJobSources] = useState<string[]>([]);
  const [resumePrefillLoading, setResumePrefillLoading] = useState(false);
  const [resumePrefillError, setResumePrefillError] = useState<string | null>(null);
  const [prefilledResumeKey, setPrefilledResumeKey] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [selectedApplication, setSelectedApplication] = useState<CareerApplication | null>(null);
  const [eventForm, setEventForm] = useState<EventForm>(emptyEventForm());
  const [savingEvent, setSavingEvent] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<CareerApplication | null>(null);
  const [deleting, setDeleting] = useState(false);
  const prefillRequestId = useRef(0);
  const prefilledValues = useRef<ApplicationPrefill | null>(null);
  const dismissalOperation = useRef(false);

  const loadData = useCallback(async (showRefresh = false) => {
    if (showRefresh) {
      setRefreshing(true);
      setLoadError(null);
    }
    try {
      const data = await fetchCareerDashboard();
      setApplications(data.applications);
      setResumeOptions(data.resumeOptions);
      setDismissedResumeKeys(data.dismissedResumeIds);
      setDismissedCount(data.dismissedCount);
      setAnalytics(data.analytics);
      if (showRefresh) toast.success("Career Intelligence refreshed.");
    } catch (error) {
      const message = errorText(error, "Could not load Career Intelligence.");
      setLoadError(message);
      toast.error(message);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  async function dismissResumeOption(option: CareerResumeOption) {
    const resumeId = careerResumeKey(option);
    if (dismissalOperation.current || dismissedResumeKeys.includes(resumeId)) return;
    dismissalOperation.current = true;
    setUpdatingDismissals(true);
    const previousResumeOptions = resumeOptions;
    const previousDismissedResumeKeys = dismissedResumeKeys;
    const previousDismissedCount = dismissedCount;
    setResumeOptions((options) => options.filter((item) => careerResumeKey(item) !== resumeId));
    setDismissedResumeKeys((keys) => dismissCareerResumeOption(keys, option));
    setDismissedCount((count) => count + 1);
    try {
      const data = await requestJson<CareerResumeOptionsResponse>("/api/career-intelligence/resume-options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "dismiss", resumeId }),
      });
      setResumeOptions(data.resumeOptions);
      setDismissedResumeKeys(data.dismissedResumeIds);
      setDismissedCount(data.dismissedCount);
    } catch (error) {
      setResumeOptions(previousResumeOptions);
      setDismissedResumeKeys(previousDismissedResumeKeys);
      setDismissedCount(previousDismissedCount);
      toast.error(errorText(error, "Could not hide that resume version."));
    } finally {
      dismissalOperation.current = false;
      setUpdatingDismissals(false);
    }
  }

  async function restoreDismissedResumeOptions() {
    if (dismissalOperation.current || dismissedCount === 0) return;
    dismissalOperation.current = true;
    setUpdatingDismissals(true);
    const previousResumeOptions = resumeOptions;
    const previousDismissedResumeKeys = dismissedResumeKeys;
    const previousDismissedCount = dismissedCount;
    setDismissedResumeKeys([]);
    setDismissedCount(0);
    try {
      const data = await requestJson<CareerResumeOptionsResponse>("/api/career-intelligence/resume-options", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "restore" }),
      });
      setResumeOptions(data.resumeOptions);
      setDismissedResumeKeys(data.dismissedResumeIds);
      setDismissedCount(data.dismissedCount);
    } catch (error) {
      setResumeOptions(previousResumeOptions);
      setDismissedResumeKeys(previousDismissedResumeKeys);
      setDismissedCount(previousDismissedCount);
      toast.error(errorText(error, "Could not restore dismissed resume versions."));
    } finally {
      dismissalOperation.current = false;
      setUpdatingDismissals(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function loadInitialData() {
      try {
        const data = await fetchCareerDashboard();
        if (cancelled) return;
        setApplications(data.applications);
        setResumeOptions(data.resumeOptions);
        setDismissedResumeKeys(data.dismissedResumeIds);
        setDismissedCount(data.dismissedCount);
        setAnalytics(data.analytics);
      } catch (error) {
        if (!cancelled) {
          const message = errorText(error, "Could not load Career Intelligence.");
          setLoadError(message);
          toast.error(message);
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    void loadInitialData();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredApplications = useMemo(() => {
    const query = search.trim().toLowerCase();
    return applications.filter((application) => {
      const matchesStatus = statusFilter === "All" || application.status === statusFilter;
      const matchesSearch = !query ||
        `${application.company} ${application.jobTitle} ${application.source}`.toLowerCase().includes(query);
      return matchesStatus && matchesSearch;
    });
  }, [applications, search, statusFilter]);

  const allUnaddedResumeOptions = useMemo(
    () => unaddedCareerResumeOptions(
      resumeOptions,
      applications.map((application) => application.submittedResume)
    ),
    [applications, resumeOptions]
  );
  const unaddedResumeOptions = useMemo(
    () => filterDismissedCareerResumeOptions(allUnaddedResumeOptions, dismissedResumeKeys),
    [allUnaddedResumeOptions, dismissedResumeKeys]
  );
  const jobSourceOptions = useMemo(() => {
    const sources: string[] = [...JOB_SOURCE_OPTIONS];
    for (const value of [...applications.map((application) => application.source), ...customJobSources]) {
      const source = value.trim();
      if (source && !sources.some((option) => option.toLowerCase() === source.toLowerCase())) {
        sources.push(source);
      }
    }
    return sources;
  }, [applications, customJobSources]);

  async function prefillFromResume(option: CareerResumeOption) {
    const requestId = ++prefillRequestId.current;
    const selectedKey = careerResumeKey(option);
    setResumePrefillLoading(true);
    setResumePrefillError(null);
    setPrefilledResumeKey(null);
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 15_000);
    try {
      const snapshot = await requestJson<GenerationVersionSnapshot>(
        `/api/generation/${encodeURIComponent(option.generationId)}/versions/${option.versionNumber}`,
        { signal: controller.signal }
      );
      if (snapshot.record.id !== option.generationId || snapshot.versionNumber !== option.versionNumber) {
        throw new Error("The saved resume version did not match the selected version.");
      }
      const details = applicationPrefillFromResume(snapshot.record);
      if (requestId !== prefillRequestId.current) return;
      const previousValues = prefilledValues.current;
      setForm((current) => ({
        ...current,
        resumeKey: selectedKey,
        company: !current.company || current.company === previousValues?.company ? details.company : current.company,
        jobTitle: !current.jobTitle || current.jobTitle === previousValues?.jobTitle ? details.jobTitle : current.jobTitle,
        jobDescription: !current.jobDescription || current.jobDescription === previousValues?.jobDescription
          ? details.jobDescription
          : current.jobDescription,
      }));
      prefilledValues.current = details;
      setPrefilledResumeKey(selectedKey);
    } catch (error) {
      if (requestId === prefillRequestId.current) {
        const message = error instanceof Error && error.name === "AbortError"
          ? "Loading the saved resume details timed out. You can enter them manually."
          : errorText(error, "Could not load the saved resume details. You can enter them manually.");
        setResumePrefillError(message);
      }
    } finally {
      clearTimeout(timeout);
      if (requestId === prefillRequestId.current) setResumePrefillLoading(false);
    }
  }

  function openCreateForm(selectedResume?: CareerResumeOption) {
    prefillRequestId.current += 1;
    prefilledValues.current = null;
    setResumePrefillError(null);
    setPrefilledResumeKey(null);
    setEditingApplication(null);
    setUnaddedResumesOpen(false);
    setAddingCustomJobSource(false);
    setCustomJobSource("");
    const initialResume = selectedResume ?? resumeOptions[0];
    setForm(emptyApplicationForm(initialResume ? careerResumeKey(initialResume) : ""));
    setFormOpen(true);
    if (initialResume) void prefillFromResume(initialResume);
  }

  function openEditForm(application: CareerApplication) {
    prefillRequestId.current += 1;
    prefilledValues.current = null;
    setResumePrefillLoading(false);
    setResumePrefillError(null);
    setPrefilledResumeKey(null);
    setAddingCustomJobSource(false);
    setCustomJobSource("");
    setEditingApplication(application);
    setForm({
      company: application.company,
      jobTitle: application.jobTitle,
      jobDescription: application.jobDescription,
      applicationDate: application.applicationDate,
      source: canonicalJobSource(application.source),
      applicationUrl: application.applicationUrl,
      status: application.status,
      notes: application.notes,
      resumeKey: careerResumeKey(application.submittedResume),
      statusDate: today(),
    });
    setSelectedApplication(null);
    setFormOpen(true);
  }

  function addCustomJobSource() {
    const source = canonicalJobSource(customJobSource);
    if (!source) return;
    if (!JOB_SOURCE_OPTIONS.some((option) => option.toLowerCase() === source.toLowerCase())) {
      setCustomJobSources((current) =>
        current.some((option) => option.toLowerCase() === source.toLowerCase())
          ? current
          : [...current, source]
      );
    }
    setForm((current) => ({ ...current, source }));
    setCustomJobSource("");
    setAddingCustomJobSource(false);
  }

  async function submitApplication(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSaving(true);
    try {
      const payload = {
        company: form.company,
        jobTitle: form.jobTitle,
        jobDescription: form.jobDescription,
        applicationDate: form.applicationDate,
        source: form.source,
        applicationUrl: form.applicationUrl,
        status: form.status,
        notes: form.notes,
      };
      if (editingApplication) {
        await requestJson<CareerApplication>(
          `/api/career-intelligence/applications/${encodeURIComponent(editingApplication.id)}`,
          {
            method: "PATCH",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ ...payload, statusOccurredAt: `${form.statusDate}T12:00:00.000Z` }),
          }
        );
        toast.success("Application updated.");
      } else {
        const selected = resumeOptions.find((option) => careerResumeKey(option) === form.resumeKey);
        if (!selected) throw new Error("Select the exact saved resume version submitted for this role.");
        await requestJson<CareerApplication>("/api/career-intelligence/applications", {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({
            ...payload,
            generationId: selected.generationId,
            versionNumber: selected.versionNumber,
          }),
        });
        toast.success("Application added to your tracker.");
      }
      setFormOpen(false);
      setEditingApplication(null);
      prefillRequestId.current += 1;
      await loadData(true);
    } catch (error) {
      toast.error(errorText(error, "Could not save this application."));
    } finally {
      setSaving(false);
    }
  }

  async function deleteSelectedApplication() {
    if (!deleteTarget) return;
    setDeleting(true);
    try {
      await requestJson<{ ok: boolean }>(
        `/api/career-intelligence/applications/${encodeURIComponent(deleteTarget.id)}`,
        { method: "DELETE" }
      );
      setApplications((current) => current.filter((application) => application.id !== deleteTarget.id));
      setDeleteTarget(null);
      if (selectedApplication?.id === deleteTarget.id) setSelectedApplication(null);
      await loadData(true);
      toast.success("Application deleted.");
    } catch (error) {
      toast.error(errorText(error, "Could not delete this application."));
    } finally {
      setDeleting(false);
    }
  }

  async function addEvent(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!selectedApplication) return;
    setSavingEvent(true);
    try {
      const payload: CreateCareerEventInput = {
        type: eventForm.type,
        occurredAt: `${eventForm.occurredAt}T12:00:00.000Z`,
        title: eventForm.title,
        details: eventForm.details,
      };
      const updated = await requestJson<CareerApplication>(
        `/api/career-intelligence/applications/${encodeURIComponent(selectedApplication.id)}/events`,
        {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(payload),
        }
      );
      setSelectedApplication(updated);
      setApplications((current) => current.map((application) =>
        application.id === updated.id ? updated : application
      ));
      setEventForm(emptyEventForm());
      await loadData(true);
      setSelectedApplication(updated);
      toast.success("Hiring event recorded.");
    } catch (error) {
      toast.error(errorText(error, "Could not record this event."));
    } finally {
      setSavingEvent(false);
    }
  }

  const total = analytics.totalApplications;
  const filteredDescription = statusFilter === "All"
    ? `${filteredApplications.length} application${filteredApplications.length === 1 ? "" : "s"}`
    : `${filteredApplications.length} ${statusFilter.toLowerCase()} application${filteredApplications.length === 1 ? "" : "s"}`;

  return (
    <div className="workspace-shell">
      <WorkspaceNavigation activePage="career-intelligence" />
      <div className="workspace-main">
        <WorkspaceHeader
          title="Career Intelligence"
          subtitle="Track every application, preserve the resume version you sent, and learn from recorded outcomes."
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search applications"
          showAccountActions={false}
          actions={
            <Button type="button" variant="outline" size="sm" disabled={refreshing} onClick={() => void loadData(true)}>
              <RefreshCw aria-hidden="true" className={refreshing ? "animate-spin" : undefined} />
              Refresh
            </Button>
          }
        />
        <main className="workspace-page-body space-y-5 overflow-y-auto">
          <section className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div className="grid size-11 place-items-center rounded-xl border border-primary/20 bg-primary/10 text-primary">
                <Sparkles aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-lg font-semibold">Your search, with a signal</h2>
                <p className="text-sm text-muted-foreground">Private to your account · Outcomes are recorded, not predicted</p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {!loading && allUnaddedResumeOptions.length > 0 && (
                <Button
                  type="button"
                  variant="outline"
                  aria-haspopup="dialog"
                  aria-label={`Show ${allUnaddedResumeOptions.length} saved resume${allUnaddedResumeOptions.length === 1 ? "" : "s"} not added to an application`}
                  onClick={() => setUnaddedResumesOpen(true)}
                >
                  <FileText aria-hidden="true" />
                  {allUnaddedResumeOptions.length} resume{allUnaddedResumeOptions.length === 1 ? "" : "s"} not added
                </Button>
              )}
              <Button type="button" onClick={() => openCreateForm()} disabled={resumeOptions.length === 0}>
                <Plus aria-hidden="true" />
                Add application
              </Button>
            </div>
          </section>

          {resumeOptions.length === 0 && !loading && (
            <div className="rounded-xl border border-primary/20 bg-primary/5 p-4 text-sm">
              Save a resume first so each application can reference the exact version submitted.
              <Link className="ml-1 inline-flex items-center gap-1 font-medium text-primary underline underline-offset-4" href="/my-resumes">
                View My Resumes <ArrowUpRight aria-hidden="true" className="size-3.5" />
              </Link>
            </div>
          )}

          {loadError && (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-rose-400/30 bg-rose-400/5 p-4 text-sm text-rose-200" role="alert">
              <span>{loadError}</span>
              <Button type="button" variant="outline" size="sm" onClick={() => void loadData(true)}>Try again</Button>
            </div>
          )}

          <section className="grid gap-3 sm:grid-cols-2 xl:grid-cols-5" aria-label="Application metrics">
            <MetricCard label="Total applications" value={total} detail="Saved and submitted" icon={Briefcase} />
            <MetricCard label="Response rate" value={`${analytics.responseRate}%`} detail={`${analytics.responseCount} recorded responses`} icon={MessageSquareText} />
            <MetricCard label="Interview rate" value={`${analytics.interviewRate}%`} detail={`${analytics.interviewCount} reached interview`} icon={CalendarDays} />
            <MetricCard label="Rejection rate" value={`${analytics.rejectionRate}%`} detail={`${analytics.rejectionCount} recorded rejections`} icon={TrendingUp} />
            <MetricCard label="Offers" value={analytics.offers} detail="Recorded offer outcomes" icon={CheckCircle2} />
          </section>

          <div className="grid gap-4 xl:grid-cols-2">
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><Activity aria-hidden="true" className="size-4 text-primary" /> Application activity</CardTitle>
                <p className="text-xs text-muted-foreground">Applications by application date; responses and interviews by event date.</p>
              </CardHeader>
              <CardContent>
                <ActivityChart analytics={analytics} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><Gauge aria-hidden="true" className="size-4 text-primary" /> Conversion rates</CardTitle>
                <p className="text-xs text-muted-foreground">{analytics.submittedApplications} submitted applications · excludes saved-only records</p>
              </CardHeader>
              <CardContent className="space-y-4">
                <ConversionRow label="Response" value={analytics.responseRate} count={analytics.responseCount} denominator={analytics.submittedApplications} color="bg-primary" />
                <ConversionRow label="Interview" value={analytics.interviewRate} count={analytics.interviewCount} denominator={analytics.submittedApplications} color="bg-accent" />
                <ConversionRow label="Rejection" value={analytics.rejectionRate} count={analytics.rejectionCount} denominator={analytics.submittedApplications} color="bg-rose-400" />
                <p className="border-t border-border/60 pt-3 text-xs text-muted-foreground">{analytics.metricsNote}</p>
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><Activity aria-hidden="true" className="size-4 text-primary" /> Current status distribution</CardTitle>
                <p className="text-xs text-muted-foreground">Actual current status of all tracked applications.</p>
              </CardHeader>
              <CardContent><StatusChart analytics={analytics} /></CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><TrendingUp aria-hidden="true" className="size-4 text-primary" /> Performance over time</CardTitle>
                <p className="text-xs text-muted-foreground">Recorded response and interview rates by application month.</p>
              </CardHeader>
              <CardContent>
                <PerformanceChart analytics={analytics} />
              </CardContent>
            </Card>
            <Card>
              <CardHeader>
                <CardTitle className="flex items-center gap-2 text-base"><Briefcase aria-hidden="true" className="size-4 text-primary" /> Role categories</CardTitle>
                <p className="text-xs text-muted-foreground">Heuristic categories derived from job titles; edit the title to correct the grouping.</p>
              </CardHeader>
              <CardContent><RoleChart analytics={analytics} /></CardContent>
            </Card>
          </div>

          <Card>
            <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-3">
              <div>
                <CardTitle className="flex items-center gap-2 text-base"><FileText aria-hidden="true" className="size-4 text-primary" /> Application tracker</CardTitle>
                <p className="mt-1 text-xs text-muted-foreground">{filteredDescription} · every entry keeps its submitted resume version</p>
              </div>
              <label className="flex items-center gap-2 text-sm text-muted-foreground">
                Status
                <select
                  className="h-9 rounded-md border border-border bg-background px-2 text-foreground"
                  value={statusFilter}
                  onChange={(event) => setStatusFilter(event.target.value as "All" | ApplicationStatus)}
                  aria-label="Filter applications by status"
                >
                  <option value="All">All statuses</option>
                  {APPLICATION_STATUSES.map((status) => <option key={status} value={status}>{status}</option>)}
                </select>
              </label>
            </CardHeader>
            <CardContent className="p-0">
              <div className="overflow-x-auto">
                <table className="w-full min-w-[850px] text-left text-sm">
                  <thead className="border-y border-border/60 text-xs uppercase tracking-wide text-muted-foreground">
                    <tr>
                      <th className="px-5 py-3">Role</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Submitted resume</th>
                      <th className="px-4 py-3">Applied</th>
                      <th className="px-5 py-3 text-right">Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading && applications.length === 0 ? (
                      <tr><td colSpan={5} className="px-5 py-12 text-center text-muted-foreground"><LoaderCircle aria-hidden="true" className="mr-2 inline size-4 animate-spin" />Loading applications…</td></tr>
                    ) : filteredApplications.length ? filteredApplications.map((application) => (
                      <tr key={application.id} className="border-b border-border/40 last:border-0">
                        <td className="px-5 py-4">
                          <strong className="block font-medium">{application.jobTitle}</strong>
                          <span className="text-xs text-muted-foreground">{application.company}{application.source ? ` · ${application.source}` : ""}</span>
                        </td>
                        <td className="px-4 py-4"><StatusBadge status={application.status} /></td>
                        <td className="px-4 py-4">
                          <span className="block text-xs font-medium">v{application.submittedResume.versionNumber} · ATS {application.submittedResume.atsScore}%</span>
                          <span className="text-xs text-muted-foreground">{trackLabel(application.submittedResume.track)} · {application.submittedResume.format === "gulf" ? "Abroad / Gulf" : "Domestic"}</span>
                        </td>
                        <td className="px-4 py-4 text-xs text-muted-foreground">{displayDate(application.applicationDate)}</td>
                        <td className="px-5 py-4">
                          <div className="flex justify-end gap-2">
                            <Button type="button" variant="outline" size="sm" onClick={() => setSelectedApplication(application)}>Timeline</Button>
                            <Button type="button" variant="outline" size="icon-sm" aria-label={`Edit ${application.jobTitle}`} onClick={() => openEditForm(application)}><Pencil aria-hidden="true" /></Button>
                            <Button type="button" variant="outline" size="icon-sm" aria-label={`Delete ${application.jobTitle}`} onClick={() => setDeleteTarget(application)}><Trash2 aria-hidden="true" /></Button>
                          </div>
                        </td>
                      </tr>
                    )) : (
                      <tr>
                        <td colSpan={5} className="px-5 py-12 text-center">
                          <p className="font-medium">{applications.length ? "No applications match these filters." : "Your tracker is ready when you are."}</p>
                          <p className="mt-1 text-xs text-muted-foreground">{applications.length ? "Try another search or status." : "Add a role and link the exact resume version you submitted."}</p>
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>

          <section className="space-y-3">
            <div className="flex items-center gap-2">
              <Sparkles aria-hidden="true" className="size-4 text-primary" />
              <h2 className="text-lg font-semibold">Career Intelligence</h2>
              <Badge variant="outline" className="text-[10px]">Evidence-based</Badge>
            </div>
            <div className="grid gap-3 lg:grid-cols-2">
              {analytics.recommendations.map((item) => <RecommendationCard key={item.id} recommendation={item} />)}
            </div>
            <p className="text-xs text-muted-foreground">Recommendations describe patterns in your recorded data, not causes or guaranteed outcomes. Link the exact resume version and record outcomes to improve the comparison.</p>
          </section>
        </main>
      </div>

      <Dialog open={unaddedResumesOpen} onOpenChange={setUnaddedResumesOpen}>
        <DialogContent className="flex max-h-[85vh] min-w-0 flex-col overflow-hidden p-0 sm:max-w-2xl">
          <DialogHeader className="min-w-0 border-b border-border/60 px-5 pb-4 pr-12 pt-5">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <DialogTitle className="text-lg leading-6">Choose a resume version</DialogTitle>
              <Badge variant="outline" className="font-normal">
                {unaddedResumeOptions.length} available
              </Badge>
            </div>
            <DialogDescription className="max-w-2xl leading-relaxed">
              Select the exact version you want to use. It will be preselected in a new application; versions already linked are hidden.
            </DialogDescription>
          </DialogHeader>
          <div
            role="list"
            aria-label="Saved resume versions not linked to applications"
            className="min-h-0 min-w-0 flex-1 space-y-3 overflow-y-auto px-5 py-4"
          >
            {unaddedResumeOptions.map((option) => (
              <div
                key={careerResumeKey(option)}
                role="listitem"
                className="flex min-w-0 flex-col gap-3 rounded-xl border border-border/70 bg-card/60 p-4 transition-colors hover:border-primary/40 hover:bg-muted/20 sm:flex-row sm:items-center sm:justify-between"
              >
                <div className="min-w-0 flex-1">
                  <p className="break-words text-sm font-semibold leading-5">
                    {option.jobTitle || "Untitled role"}
                  </p>
                  {option.company && (
                    <p className="mt-0.5 break-words text-sm text-muted-foreground">{option.company}</p>
                  )}
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <Badge variant="secondary" className="font-normal">v{option.versionNumber}</Badge>
                    <Badge variant="outline" className="font-normal">{trackLabel(option.track)}</Badge>
                    <Badge variant="outline" className="font-normal">
                      {option.format === "gulf" ? "Abroad / Gulf" : "Domestic"}
                    </Badge>
                    <Badge variant="outline" className="font-normal">ATS {option.atsScore}%</Badge>
                    {option.current && <Badge className="font-normal">Current</Badge>}
                  </div>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Saved {displayDateTime(option.savedAt)}
                  </p>
                </div>
                <div className="flex w-full shrink-0 gap-2 sm:w-auto">
                  <Button
                    type="button"
                    size="sm"
                    className="flex-1 sm:flex-none"
                    aria-label={`Start an application with version ${option.versionNumber} of ${option.jobTitle || "untitled role"}${option.company ? ` at ${option.company}` : ""}`}
                    onClick={() => openCreateForm(option)}
                  >
                    <Plus aria-hidden="true" />
                    Start application
                  </Button>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="shrink-0"
                    aria-label={`Hide version ${option.versionNumber} of ${option.jobTitle || "untitled role"} from this list`}
                    title="Hide from this list"
                    disabled={updatingDismissals}
                    onClick={() => void dismissResumeOption(option)}
                  >
                    <X aria-hidden="true" />
                  </Button>
                </div>
              </div>
            ))}
          </div>
          <DialogFooter className="mx-0 mb-0 flex-row flex-wrap items-center justify-between gap-3 border-border/60 px-5 py-3">
            <p className="min-w-0 flex-1 text-xs text-muted-foreground">
              Choosing a version opens the application form with it selected.
            </p>
            {dismissedCount > 0 && (
              <Button
                type="button"
                variant="ghost"
                size="sm"
                disabled={updatingDismissals}
                onClick={() => void restoreDismissedResumeOptions()}
              >
                Restore dismissed ({dismissedCount})
              </Button>
            )}
            <Button type="button" variant="outline" onClick={() => setUnaddedResumesOpen(false)}>Close</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={formOpen} onOpenChange={(open) => {
        if (!saving) {
          setFormOpen(open);
          if (!open) {
            setEditingApplication(null);
            setAddingCustomJobSource(false);
            setCustomJobSource("");
            prefillRequestId.current += 1;
            setResumePrefillLoading(false);
          }
        }
      }}>
        <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>{editingApplication ? "Edit application" : "Add application"}</DialogTitle>
            <DialogDescription>
              {editingApplication
                ? "Update application details. The submitted resume version is kept immutable."
                : "Select the exact resume version you submitted, review its extracted details, and confirm before adding."}
            </DialogDescription>
          </DialogHeader>
          <form onSubmit={(event) => void submitApplication(event)} className="space-y-4">
            {!editingApplication && (
              <div className="space-y-2">
                <Field label="Submitted resume version" required>
                  <select
                    required
                    className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
                    value={form.resumeKey}
                    onChange={(event) => {
                      const selected = resumeOptions.find((option) => careerResumeKey(option) === event.target.value);
                      setForm((current) => ({ ...current, resumeKey: event.target.value }));
                      if (selected) void prefillFromResume(selected);
                    }}
                  >
                    <option value="" disabled>Select a saved resume version</option>
                    {resumeOptions.map((option) => (
                      <option key={careerResumeKey(option)} value={careerResumeKey(option)}>
                        v{option.versionNumber} · {option.company || option.jobTitle} · {option.jobTitle} · ATS {option.atsScore}% · {trackLabel(option.track)} · {option.format === "gulf" ? "Abroad / Gulf" : "Domestic"}
                      </option>
                    ))}
                  </select>
                </Field>
                {resumePrefillLoading && <p role="status" className="text-xs text-muted-foreground">Loading details from the saved resume version…</p>}
                {prefilledResumeKey === form.resumeKey && (
                  <p role="status" className="text-xs text-emerald-300">
                    Details loaded from this resume version. Review or edit them before confirming
                    {form.jobDescription ? "." : "; no saved job description was recorded, so add it manually."}
                  </p>
                )}
                {resumePrefillError && <p role="alert" className="text-xs text-rose-300">{resumePrefillError}</p>}
              </div>
            )}
            {editingApplication && (
              <div className="rounded-lg border border-border/60 bg-muted/20 p-3 text-sm">
                <span className="font-medium">Linked resume: </span>
                v{editingApplication.submittedResume.versionNumber} · ATS {editingApplication.submittedResume.atsScore}% · {trackLabel(editingApplication.submittedResume.track)} · {editingApplication.submittedResume.format === "gulf" ? "Abroad / Gulf" : "Domestic"} · {editingApplication.submittedResume.jobTitle}
              </div>
            )}
            <div className="grid gap-3 sm:grid-cols-2">
              <Field label="Company" required><Input required maxLength={160} value={form.company} onChange={(event) => setForm((current) => ({ ...current, company: event.target.value }))} /></Field>
              <Field label="Job title" required><Input required maxLength={160} value={form.jobTitle} onChange={(event) => setForm((current) => ({ ...current, jobTitle: event.target.value }))} /></Field>
              <Field label="Application date" required><Input type="date" required value={form.applicationDate} onChange={(event) => setForm((current) => ({ ...current, applicationDate: event.target.value }))} /></Field>
              <div className="space-y-1.5 text-sm">
                <label htmlFor="application-job-source" className="block text-xs font-medium text-muted-foreground">
                  Job source
                </label>
                <div className="flex gap-2">
                  <select
                    id="application-job-source"
                    className="h-10 min-w-0 flex-1 rounded-md border border-border bg-background px-3 text-sm text-foreground"
                    value={form.source}
                    onChange={(event) => setForm((current) => ({ ...current, source: event.target.value }))}
                  >
                    <option value="" disabled>Select a source</option>
                    {jobSourceOptions.map((source) => <option key={source} value={source}>{source}</option>)}
                    {form.source && !jobSourceOptions.some((source) => source === form.source) && (
                      <option value={form.source}>{form.source}</option>
                    )}
                  </select>
                  <Button
                    type="button"
                    variant="outline"
                    size="icon"
                    aria-label={addingCustomJobSource ? "Close custom job source" : "Add custom job source"}
                    aria-expanded={addingCustomJobSource}
                    onClick={() => {
                      setAddingCustomJobSource((open) => !open);
                      setCustomJobSource("");
                    }}
                  >
                    <Plus aria-hidden="true" />
                  </Button>
                </div>
                {addingCustomJobSource && (
                  <div className="flex gap-2">
                    <Input
                      aria-label="Custom job source"
                      maxLength={120}
                      placeholder="Enter another job source"
                      value={customJobSource}
                      onChange={(event) => setCustomJobSource(event.target.value)}
                      onKeyDown={(event) => {
                        if (event.key === "Enter") {
                          event.preventDefault();
                          if (customJobSource.trim()) addCustomJobSource();
                        }
                      }}
                    />
                    <Button type="button" size="sm" disabled={!customJobSource.trim()} onClick={addCustomJobSource}>
                      <Plus aria-hidden="true" />
                      Add
                    </Button>
                  </div>
                )}
              </div>
              <Field label="Application URL"><Input type="url" maxLength={2_000} placeholder="https://" value={form.applicationUrl} onChange={(event) => setForm((current) => ({ ...current, applicationUrl: event.target.value }))} /></Field>
              <Field label="Current status" required>
                <select
                  className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
                  value={form.status}
                  onChange={(event) => setForm((current) => ({ ...current, status: event.target.value as ApplicationStatus }))}
                >
                  {APPLICATION_STATUSES.map((status) => <option key={status} value={status}>{status}</option>)}
                </select>
              </Field>
              {editingApplication && form.status !== editingApplication.status && (
                <Field label="Status event date" required><Input type="date" required value={form.statusDate} onChange={(event) => setForm((current) => ({ ...current, statusDate: event.target.value }))} /></Field>
              )}
            </div>
            <Field label="Job description"><Textarea rows={5} maxLength={50_000} placeholder="Paste the role description to keep it with this application…" value={form.jobDescription} onChange={(event) => setForm((current) => ({ ...current, jobDescription: event.target.value }))} /></Field>
            <Field label="Notes"><Textarea rows={3} maxLength={10_000} placeholder="Recruiter, follow-up, or preparation notes…" value={form.notes} onChange={(event) => setForm((current) => ({ ...current, notes: event.target.value }))} /></Field>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={saving} onClick={() => setFormOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={saving || resumePrefillLoading || (!editingApplication && !form.resumeKey)}>
                {saving && <LoaderCircle aria-hidden="true" className="animate-spin" />}
                {saving ? "Saving…" : editingApplication ? "Save changes" : "Confirm & add application"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Dialog open={selectedApplication !== null} onOpenChange={(open) => !open && setSelectedApplication(null)}>
        {selectedApplication && (
          <DialogContent className="max-h-[90vh] overflow-y-auto sm:max-w-3xl">
            <DialogHeader>
              <DialogTitle>{selectedApplication.jobTitle} · {selectedApplication.company}</DialogTitle>
              <DialogDescription>
                {selectedApplication.status} · Applied {displayDate(selectedApplication.applicationDate)} · Source: {selectedApplication.source || "Not recorded"}
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg border border-border/60 p-3">
                <p className="text-xs text-muted-foreground">Submitted resume version</p>
                <strong className="mt-1 block">v{selectedApplication.submittedResume.versionNumber} · ATS {selectedApplication.submittedResume.atsScore}%</strong>
                <span className="text-xs text-muted-foreground">{trackLabel(selectedApplication.submittedResume.track)} · {selectedApplication.submittedResume.format === "gulf" ? "Abroad / Gulf" : "Domestic"} · {selectedApplication.submittedResume.jobTitle} · {displayDateTime(selectedApplication.submittedResume.savedAt)}</span>
              </div>
              <div className="rounded-lg border border-border/60 p-3">
                <p className="text-xs text-muted-foreground">Job description</p>
                <p className="mt-1 line-clamp-3 text-sm">{selectedApplication.jobDescription || "No job description recorded."}</p>
              </div>
            </div>
            {selectedApplication.applicationUrl && (
              <a className="inline-flex items-center gap-1 text-sm text-primary underline underline-offset-4" href={selectedApplication.applicationUrl} target="_blank" rel="noreferrer">
                Open application <ArrowUpRight aria-hidden="true" className="size-3.5" />
              </a>
            )}
            {selectedApplication.notes && <p className="whitespace-pre-wrap rounded-lg bg-muted/20 p-3 text-sm">{selectedApplication.notes}</p>}

            <section className="space-y-3">
              <h3 className="flex items-center gap-2 text-sm font-semibold"><Clock3 aria-hidden="true" className="size-4 text-primary" /> Hiring timeline</h3>
              <ol className="space-y-3 border-l border-border/70 pl-4">
                {[...selectedApplication.events].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt)).map((item) => (
                  <li key={item.id} className="relative">
                    <span className="absolute -left-[1.32rem] top-1.5 size-2 rounded-full bg-primary" />
                    <p className="text-sm font-medium">{item.title}</p>
                    <p className="text-xs text-muted-foreground">{displayDateTime(item.occurredAt)}</p>
                    {item.details && <p className="mt-1 whitespace-pre-wrap text-sm text-muted-foreground">{item.details}</p>}
                  </li>
                ))}
              </ol>
            </section>

            <form onSubmit={(event) => void addEvent(event)} className="space-y-3 rounded-xl border border-border/60 bg-muted/10 p-4">
              <h3 className="text-sm font-semibold">Record a dated event</h3>
              <div className="grid gap-3 sm:grid-cols-3">
                <Field label="Event type" required>
                  <select
                    className="h-10 w-full rounded-md border border-border bg-background px-3 text-sm text-foreground"
                    value={eventForm.type}
                    onChange={(event) => setEventForm((current) => ({ ...current, type: event.target.value as EventForm["type"] }))}
                  >
                    {CAREER_EVENT_TYPES.filter((type) => type !== "status-change").map((type) => (
                      <option key={type} value={type}>{EVENT_LABELS[type]}</option>
                    ))}
                  </select>
                </Field>
                <Field label="Date" required><Input type="date" required value={eventForm.occurredAt} onChange={(event) => setEventForm((current) => ({ ...current, occurredAt: event.target.value }))} /></Field>
                <Field label="Event title" required><Input required maxLength={120} placeholder="e.g. Recruiter screen" value={eventForm.title} onChange={(event) => setEventForm((current) => ({ ...current, title: event.target.value }))} /></Field>
              </div>
              <Field label="Details"><Textarea rows={2} maxLength={2_000} placeholder="Optional context" value={eventForm.details} onChange={(event) => setEventForm((current) => ({ ...current, details: event.target.value }))} /></Field>
              <div className="flex justify-end">
                <Button type="submit" size="sm" disabled={savingEvent}>
                  {savingEvent ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Send aria-hidden="true" />}
                  Record event
                </Button>
              </div>
            </form>
            <DialogFooter>
              <Button type="button" variant="outline" onClick={() => openEditForm(selectedApplication)}>Edit application</Button>
              <Button type="button" variant="outline" onClick={() => setSelectedApplication(null)}>Close</Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>

      <Dialog open={deleteTarget !== null} onOpenChange={(open) => !open && !deleting && setDeleteTarget(null)}>
        {deleteTarget && (
          <DialogContent className="sm:max-w-md">
            <DialogHeader>
              <DialogTitle>Delete this application?</DialogTitle>
              <DialogDescription>
                This removes the tracker entry and its timeline. It does not delete the linked resume or its versions.
              </DialogDescription>
            </DialogHeader>
            <DialogFooter>
              <Button type="button" variant="outline" disabled={deleting} onClick={() => setDeleteTarget(null)}>Cancel</Button>
              <Button type="button" variant="destructive" disabled={deleting} onClick={() => void deleteSelectedApplication()}>
                {deleting ? <LoaderCircle aria-hidden="true" className="animate-spin" /> : <Trash2 aria-hidden="true" />}
                Delete application
              </Button>
            </DialogFooter>
          </DialogContent>
        )}
      </Dialog>
    </div>
  );
}

function MetricCard({
  label,
  value,
  detail,
  icon: Icon,
}: {
  label: string;
  value: string | number;
  detail: string;
  icon: typeof Briefcase;
}) {
  return (
    <Card>
      <CardContent className="flex items-start justify-between gap-3 p-4">
        <div>
          <p className="text-xs font-medium text-muted-foreground">{label}</p>
          <strong className="mt-1 block text-2xl tracking-tight">{value}</strong>
          <p className="mt-1 text-[11px] text-muted-foreground">{detail}</p>
        </div>
        <span className="grid size-9 place-items-center rounded-lg border border-primary/20 bg-primary/10 text-primary">
          <Icon aria-hidden="true" className="size-4" />
        </span>
      </CardContent>
    </Card>
  );
}

function StatusBadge({ status }: { status: ApplicationStatus }) {
  return <Badge variant="outline" className={statusTone(status)}>{status}</Badge>;
}

function Field({
  label,
  required,
  children,
}: {
  label: string;
  required?: boolean;
  children: React.ReactNode;
}) {
  return (
    <label className="block space-y-1.5 text-sm">
      <span className="text-xs font-medium text-muted-foreground">{label}{required ? " *" : ""}</span>
      {children}
    </label>
  );
}

function ActivityChart({ analytics }: { analytics: CareerAnalytics }) {
  const maximum = Math.max(1, ...analytics.activity.flatMap((item) => [item.applications, item.responses, item.interviews]));
  return (
    <div>
      <div className="mb-3 flex flex-wrap gap-4 text-xs text-muted-foreground">
        <Legend color="bg-primary" label="Applications" />
        <Legend color="bg-accent" label="Responses" />
        <Legend color="bg-emerald-400" label="Interviews" />
      </div>
      <div className="grid h-44 grid-cols-6 items-end gap-2 border-b border-l border-border/60 px-2 pb-2" role="img" aria-label="Six-month application activity bar chart">
        {analytics.activity.map((month) => (
          <div key={month.month} className="flex h-full flex-col items-center justify-end gap-2">
            <div className="flex h-full w-full items-end justify-center gap-1">
              {[["applications", month.applications, "bg-primary"], ["responses", month.responses, "bg-accent"], ["interviews", month.interviews, "bg-emerald-400"]].map(([key, value, color]) => (
                <span
                  key={String(key)}
                  title={`${key}: ${value}`}
                  className={`min-h-1 w-2.5 rounded-t ${color} opacity-90`}
                  style={{ height: `${Math.max(3, (Number(value) / maximum) * 100)}%` }}
                />
              ))}
            </div>
            <span className="text-[10px] text-muted-foreground">{month.label}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

function ConversionRow({
  label,
  value,
  count,
  denominator,
  color,
}: {
  label: string;
  value: number;
  count: number;
  denominator: number;
  color: string;
}) {
  return (
    <div className="space-y-1.5">
      <div className="flex justify-between text-sm">
        <span>{label}</span>
        <span className="font-medium">{value}% <span className="text-xs text-muted-foreground">({count}/{denominator})</span></span>
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted/60">
        <div className={`h-full rounded-full ${color}`} style={{ width: `${Math.min(100, value)}%` }} />
      </div>
    </div>
  );
}

function PerformanceChart({ analytics }: { analytics: CareerAnalytics }) {
  const width = 600;
  const height = 190;
  const left = 34;
  const right = 12;
  const top = 14;
  const bottom = 32;
  const chartWidth = width - left - right;
  const chartHeight = height - top - bottom;
  const pointFor = (index: number, value: number) => ({
    x: left + (analytics.performance.length <= 1 ? chartWidth / 2 : (index / (analytics.performance.length - 1)) * chartWidth),
    y: top + ((100 - value) / 100) * chartHeight,
  });
  const responseLine = analytics.performance.map((item, index) => {
    const point = pointFor(index, item.responseRate);
    return `${point.x},${point.y}`;
  }).join(" ");
  const interviewLine = analytics.performance.map((item, index) => {
    const point = pointFor(index, item.interviewRate);
    return `${point.x},${point.y}`;
  }).join(" ");
  return (
    <div>
      <div className="mb-2 flex gap-4 text-xs text-muted-foreground">
        <Legend color="bg-primary" label="Response rate" />
        <Legend color="bg-accent" label="Interview rate" />
      </div>
      <svg viewBox={`0 0 ${width} ${height}`} className="w-full overflow-visible" role="img" aria-label="Monthly response and interview rates">
        {[0, 25, 50, 75, 100].map((value) => {
          const y = top + ((100 - value) / 100) * chartHeight;
          return (
            <g key={value}>
              <line x1={left} x2={width - right} y1={y} y2={y} stroke="currentColor" opacity=".12" />
              <text x="0" y={y + 3} fontSize="9" fill="currentColor" opacity=".6">{value}%</text>
            </g>
          );
        })}
        <polyline points={responseLine} fill="none" stroke="#C80815" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        <polyline points={interviewLine} fill="none" stroke="#800000" strokeWidth="3" strokeLinejoin="round" strokeLinecap="round" />
        {analytics.performance.map((item, index) => {
          const response = pointFor(index, item.responseRate);
          const interview = pointFor(index, item.interviewRate);
          const x = pointFor(index, 0).x;
          return (
            <g key={item.month}>
              <circle cx={response.x} cy={response.y} r="4" fill="#C80815"><title>{item.label} response rate {item.responseRate}% ({item.applications} applications)</title></circle>
              <circle cx={interview.x} cy={interview.y} r="4" fill="#800000"><title>{item.label} interview rate {item.interviewRate}% ({item.applications} applications)</title></circle>
              <text x={x} y={height - 8} textAnchor="middle" fontSize="10" fill="currentColor" opacity=".6">{item.label}</text>
            </g>
          );
        })}
      </svg>
      {analytics.performance.every((item) => item.applications === 0) && (
        <p className="mt-1 text-center text-xs text-muted-foreground">Add applications to see monthly performance.</p>
      )}
    </div>
  );
}

function RoleChart({ analytics }: { analytics: CareerAnalytics }) {
  if (!analytics.roleCategories.length) {
    return <p className="py-8 text-center text-sm text-muted-foreground">Role categories appear as you add applications.</p>;
  }
  const maximum = Math.max(1, ...analytics.roleCategories.map((item) => item.count));
  return (
    <div className="space-y-3">
      {analytics.roleCategories.map((item) => (
        <div key={item.category} className="space-y-1">
          <div className="flex justify-between text-xs"><span>{item.category}</span><span className="text-muted-foreground">{item.count}</span></div>
          <div className="h-2 overflow-hidden rounded-full bg-muted/60">
            <div className="h-full rounded-full bg-gradient-to-r from-primary to-accent" style={{ width: `${(item.count / maximum) * 100}%` }} />
          </div>
        </div>
      ))}
    </div>
  );
}

function StatusChart({ analytics }: { analytics: CareerAnalytics }) {
  const maximum = Math.max(1, ...analytics.statusDistribution.map((item) => item.count));
  return (
    <div className="space-y-2.5">
      {analytics.statusDistribution.map((item) => (
        <div key={item.status} className="grid grid-cols-[6rem_1fr_2rem] items-center gap-2">
          <span className="truncate text-xs text-muted-foreground">{item.status}</span>
          <div className="h-2 overflow-hidden rounded-full bg-muted/60">
            <div className="h-full rounded-full bg-primary" style={{ width: `${(item.count / maximum) * 100}%` }} />
          </div>
          <span className="text-right text-xs font-medium">{item.count}</span>
        </div>
      ))}
    </div>
  );
}

function RecommendationCard({ recommendation }: { recommendation: CareerRecommendation }) {
  return (
    <Card className="border-primary/15">
      <CardContent className="space-y-3 p-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-semibold">{recommendation.title}</h3>
          <Badge variant="outline">{recommendation.confidence} confidence · n={recommendation.sampleSize}</Badge>
        </div>
        <p className="text-sm leading-relaxed">{recommendation.recommendation}</p>
        <div className="rounded-lg border border-border/50 bg-muted/10 p-3">
          <p className="text-xs font-medium text-muted-foreground">Data behind this</p>
          <p className="mt-1 text-sm">{recommendation.evidence}</p>
        </div>
        <p className="text-xs text-muted-foreground">{recommendation.caveat}</p>
      </CardContent>
    </Card>
  );
}

function Legend({ color, label }: { color: string; label: string }) {
  return <span className="inline-flex items-center gap-1.5"><i className={`size-2 rounded-full ${color}`} />{label}</span>;
}
