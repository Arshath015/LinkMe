"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import {
  ArrowLeft,
  ArrowUpRight,
  FileText,
  History,
  LoaderCircle,
  RefreshCw,
  Trash2,
  ZoomIn,
  ZoomOut,
} from "lucide-react";
import { toast } from "sonner";
import { WorkspaceHeader, WorkspaceNavigation } from "@/components/app/workspace-navigation";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { errorText, readApi } from "@/lib/clientError";
import type { GenerationRecord, HistorySummary } from "@/lib/types";
import type { KnowledgeBaseTrack } from "@/lib/knowledge-base/types";

function createdLabel(value: string) {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? "Date unavailable"
    : new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(date);
}

const HISTORY_LOAD_TIMEOUT_MS = 10_000;
const RESUME_ACTION_TIMEOUT_MS = 15_000;

type ResumeVersionSummary = {
  versionNumber: number;
  savedAt: string;
  jobTitle: string;
  company: string;
  format: GenerationRecord["format"];
  track: string;
  domain: string;
  atsScore: number;
  current: boolean;
};

type ResumeVersionSnapshot = {
  versionNumber: number;
  savedAt: string;
  record: GenerationRecord;
  availableFiles: string[];
};

export function MyResumes() {
  const [history, setHistory] = useState<HistorySummary[]>([]);
  const [tracks, setTracks] = useState<KnowledgeBaseTrack[]>([]);
  const [search, setSearch] = useState("");
  const [loading, setLoading] = useState(true);
  const [historyError, setHistoryError] = useState<string | null>(null);
  const [historyReload, setHistoryReload] = useState(0);
  const [openingId, setOpeningId] = useState<string | null>(null);
  const [openingAction, setOpeningAction] = useState<"open" | "versions" | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [resumeToDelete, setResumeToDelete] = useState<HistorySummary | null>(null);
  const [selectedResume, setSelectedResume] = useState<GenerationRecord | null>(null);
  const [initialResumeVersions, setInitialResumeVersions] = useState<ResumeVersionSummary[] | undefined>();

  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), HISTORY_LOAD_TIMEOUT_MS);

    async function loadHistory() {
      try {
        const response = await fetch("/api/history", { signal: controller.signal });
        const data = await readApi<HistorySummary[]>(response);
        if (!response.ok) throw new Error("Could not load your resume history.");
        if (!Array.isArray(data)) throw new Error("Resume history returned an invalid response.");
        if (!cancelled) setHistory(data);
      } catch (error) {
        if (!cancelled) {
          const message = error instanceof Error && error.name === "AbortError"
            ? "Loading your resumes timed out. Check your connection and try again."
            : errorText(error, "Could not load your resume history.");
          setHistoryError(message);
          toast.error(message);
        }
      } finally {
        clearTimeout(timeout);
        if (!cancelled) setLoading(false);
      }
    }

    void loadHistory();
    return () => {
      cancelled = true;
      controller.abort();
      clearTimeout(timeout);
    };
  }, [historyReload]);

  useEffect(() => {
    let cancelled = false;
    async function loadTracks() {
      try {
        const response = await fetch("/api/knowledge-base/tracks");
        const data = await readApi<KnowledgeBaseTrack[]>(response);
        if (!response.ok) throw new Error("Could not load Knowledge Base types.");
        if (!Array.isArray(data)) throw new Error("Knowledge Base types returned an invalid response.");
        if (!cancelled) setTracks(data);
      } catch (error) {
        if (!cancelled) toast.error(errorText(error, "Could not load Knowledge Base types."));
      }
    }

    void loadTracks();
    return () => {
      cancelled = true;
    };
  }, []);

  const filteredHistory = useMemo(() => {
    const query = search.trim().toLowerCase();
    if (!query) return history;
    return history.filter((item) =>
      `${item.jobTitle} ${item.company} ${item.domain} ${item.track ?? ""}`.toLowerCase().includes(query)
    );
  }, [history, search]);

  function refreshHistory() {
    setLoading(true);
    setHistoryError(null);
    setHistoryReload((attempt) => attempt + 1);
  }

  async function openResume(id: string, openVersionHistory = false) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), RESUME_ACTION_TIMEOUT_MS);
    setOpeningId(id);
    setOpeningAction(openVersionHistory ? "versions" : "open");
    try {
      let record: GenerationRecord;
      if (openVersionHistory) {
        const versionsResponse = await fetch(
          `/api/generation/${encodeURIComponent(id)}/versions`,
          { signal: controller.signal }
        );
        const versions = await readApi<ResumeVersionSummary[]>(versionsResponse);
        if (!versionsResponse.ok || !Array.isArray(versions)) {
          throw new Error("Could not load this resume's version history.");
        }
        const currentVersion = versions.find((version) => version.current);
        if (!currentVersion) throw new Error("This resume has no current saved version.");
        const snapshotResponse = await fetch(
          `/api/generation/${encodeURIComponent(id)}/versions/${currentVersion.versionNumber}`,
          { signal: controller.signal }
        );
        const snapshot = await readApi<ResumeVersionSnapshot>(snapshotResponse);
        if (!snapshotResponse.ok || snapshot.record?.id !== id || !snapshot.record.resolvedResume) {
          throw new Error("Could not open the current saved resume version.");
        }
        setInitialResumeVersions(versions);
        record = snapshot.record;
      } else {
        const response = await fetch(`/api/generation/${encodeURIComponent(id)}`, {
          signal: controller.signal,
        });
        record = await readApi<GenerationRecord>(response);
        if (!response.ok) throw new Error("Could not open this resume.");
        if (record.id !== id || !record.resolvedResume) {
          throw new Error("The resume record is incomplete.");
        }
        setInitialResumeVersions(undefined);
      }
      setSelectedResume(record);
    } catch (error) {
      const message = error instanceof Error && error.name === "AbortError"
        ? "Loading this resume timed out. Please try again."
        : errorText(error, openVersionHistory
          ? "Could not load this resume's version history."
          : "Could not open this resume.");
      toast.error(message);
    } finally {
      clearTimeout(timeout);
      setOpeningId(null);
      setOpeningAction(null);
    }
  }

  async function deleteResume() {
    if (!resumeToDelete) return;
    const item = resumeToDelete;
    setDeletingId(item.id);
    try {
      const response = await fetch(`/api/generation/${encodeURIComponent(item.id)}`, { method: "DELETE" });
      const result = await readApi<{ ok?: boolean }>(response);
      if (!response.ok || result.ok !== true) throw new Error("Could not delete this resume.");
      setHistory((current) => current.filter((entry) => entry.id !== item.id));
      setResumeToDelete(null);
      toast.success("Resume and saved files deleted.");
    } catch (error) {
      toast.error(errorText(error, "Could not delete this resume."));
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div className="workspace-shell">
      <WorkspaceNavigation activePage="my-resumes" />
      <div className="workspace-main">
        <WorkspaceHeader
          title="My Resumes"
          subtitle="Reopen a resume to continue editing, or delete saved files you no longer need."
          searchValue={search}
          onSearchChange={setSearch}
          searchPlaceholder="Search your resumes"
          showAccountActions={false}
        />
        <main className="workspace-page-body my-resumes-page">
          {selectedResume ? (
            <ResumeHistoryDetail
              record={selectedResume}
              initialVersions={initialResumeVersions}
              onBack={() => {
                setSelectedResume(null);
                setInitialResumeVersions(undefined);
              }}
              onRestored={(updated) => {
                setSelectedResume(updated);
                setHistory((items) => items.map((item) =>
                  item.id === updated.id
                    ? {
                        ...item,
                        jobTitle: updated.jobTitle,
                        company: updated.company,
                        format: updated.format,
                        track: updated.track,
                        domain: updated.domain,
                        atsScore: updated.atsScore,
                        versionNumber: updated.versionNumber,
                      }
                    : item
                ));
              }}
            />
          ) : (
            <>
              <div className="my-resumes-summary">
                <div>
                  <span className="my-resumes-summary-label">Saved generations</span>
                  <strong>{loading && history.length === 0 ? "—" : history.length}</strong>
                </div>
                <div className="my-resumes-summary-actions">
                  <Button type="button" variant="outline" size="sm" disabled={loading} onClick={refreshHistory}>
                    <RefreshCw aria-hidden="true" className={loading ? "animate-spin" : undefined} />
                    Refresh
                  </Button>
                  <Link href="/">
                    <Button><FileText aria-hidden="true" /> Create a resume</Button>
                  </Link>
                </div>
              </div>
              <Card className="my-resumes-card">
                <CardContent className="p-0">
                  <div className="my-resumes-table-wrap">
                    <table className="my-resumes-table">
                      <thead>
                        <tr>
                          <th scope="col">Resume</th>
                          <th scope="col">Knowledge Base</th>
                          <th scope="col">Format</th>
                          <th scope="col">ATS score</th>
                          <th scope="col">Created</th>
                          <th scope="col"><span className="sr-only">Actions</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {historyError && (
                          <tr>
                            <td colSpan={6} className="my-resumes-load-error" role="alert">
                              <span>{historyError}</span>
                              <Button type="button" variant="outline" size="sm" onClick={refreshHistory}>
                                Retry
                              </Button>
                            </td>
                          </tr>
                        )}
                        {loading ? (
                          <tr>
                            <td colSpan={6} className="my-resumes-loading" role="status">
                              <LoaderCircle aria-hidden="true" className="animate-spin" />
                              Loading your resumes…
                            </td>
                          </tr>
                        ) : (
                          filteredHistory.map((item) => (
                            <tr key={item.id}>
                              <td>
                                <strong>{item.jobTitle || "Untitled role"}</strong>
                                <span>{item.company || item.domain || "Company not specified"}</span>
                              </td>
                              <td>{tracks.find((track) => track.id === item.track)?.label ?? item.track ?? "Core AI"}</td>
                              <td>{item.format === "gulf" ? "Abroad / Gulf" : "Domestic"}</td>
                              <td><Badge variant="outline">{item.atsScore}%</Badge></td>
                              <td>{createdLabel(item.createdAt)}</td>
                              <td>
                                <div className="my-resumes-row-actions">
                                  <Button
                                    type="button"
                                    className="my-resumes-open-button"
                                    variant="outline"
                                    size="sm"
                                    aria-label={`Open ${item.jobTitle || "resume"}`}
                                    disabled={openingId !== null || deletingId !== null}
                                    onClick={() => void openResume(item.id)}
                                  >
                                    {openingId === item.id && openingAction === "open" ? (
                                      <><LoaderCircle aria-hidden="true" className="animate-spin" /> Opening…</>
                                    ) : "Open resume"}
                                    {openingId !== item.id && <ArrowUpRight aria-hidden="true" />}
                                  </Button>
                                  <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    aria-label={`Resume version history for ${item.jobTitle || "resume"}`}
                                    title="Resume version history"
                                    disabled={openingId !== null || deletingId !== null}
                                    onClick={() => void openResume(item.id, true)}
                                  >
                                    {openingId === item.id && openingAction === "versions" ? (
                                      <><LoaderCircle aria-hidden="true" className="animate-spin" /> Loading…</>
                                    ) : (
                                      <><History aria-hidden="true" /> Versions</>
                                    )}
                                  </Button>
                                  <Button
                                    type="button"
                                    className="my-resumes-delete-button"
                                    variant="outline"
                                    size="sm"
                                    aria-label={`Delete ${item.jobTitle || "resume"}`}
                                    title="Delete"
                                    disabled={openingId !== null || deletingId !== null}
                                    onClick={() => setResumeToDelete(item)}
                                  >
                                    <Trash2 aria-hidden="true" />
                                    Delete
                                  </Button>
                                </div>
                              </td>
                            </tr>
                          ))
                        )}
                        {!loading && !historyError && filteredHistory.length === 0 && (
                          <tr>
                            <td colSpan={6} className="my-resumes-empty">
                              {history.length ? "No resumes match your search." : "No saved resumes yet. Generate a resume to see it here."}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </CardContent>
              </Card>
            </>
          )}
        </main>
      </div>
      <Dialog
        open={resumeToDelete !== null}
        onOpenChange={(open) => {
          if (!open && deletingId === null) setResumeToDelete(null);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Delete this saved resume?</DialogTitle>
            <DialogDescription>
              This will permanently delete “{resumeToDelete?.jobTitle || "Untitled role"}”
              {resumeToDelete?.company ? ` for ${resumeToDelete.company}` : ""} and its saved files.
              This action cannot be undone.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              disabled={deletingId !== null}
              onClick={() => setResumeToDelete(null)}
            >
              Cancel
            </Button>
            <Button
              type="button"
              variant="destructive"
              disabled={deletingId !== null}
              onClick={() => void deleteResume()}
            >
              {deletingId !== null && <LoaderCircle aria-hidden="true" className="animate-spin" />}
              {deletingId !== null ? "Deleting…" : "Delete resume"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function ResumeHistoryDetail({
  record,
  initialVersions,
  onBack,
  onRestored,
}: {
  record: GenerationRecord;
  initialVersions?: ResumeVersionSummary[];
  onBack: () => void;
  onRestored: (record: GenerationRecord) => void;
}) {
  const [document, setDocument] = useState<"resume" | "cover-letter">("resume");
  const [zoom, setZoom] = useState(100);
  const [viewedRecord, setViewedRecord] = useState(record);
  const [viewedVersion, setViewedVersion] = useState(record.versionNumber ?? 1);
  const [versionsOpen, setVersionsOpen] = useState(initialVersions !== undefined);
  const [versionsLoading, setVersionsLoading] = useState(false);
  const [restoringVersion, setRestoringVersion] = useState(false);
  const [versions, setVersions] = useState<ResumeVersionSummary[]>(initialVersions ?? []);
  const [compareRecord, setCompareRecord] = useState<GenerationRecord | null>(null);
  const [compareOpen, setCompareOpen] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  const [preview, setPreview] = useState<{
    key: string;
    url?: string;
    error?: string;
    loading: boolean;
  }>({ key: "", loading: true });
  const fileStem = document === "resume" ? "resume" : "cover-letter";
  const documentLabel = document === "resume" ? "Resume" : "Cover letter";
  const resumeId = viewedRecord.id;
  const documentVersion = viewedRecord.resumeDocumentVersion ?? 0;
  const previewKey = `${resumeId}-${viewedVersion}-${fileStem}-${documentVersion}-${previewAttempt}`;

  async function loadVersions() {
    setVersionsLoading(true);
    try {
      const response = await fetch(`/api/generation/${encodeURIComponent(record.id)}/versions`);
      const data = await readApi<ResumeVersionSummary[]>(response);
      if (!response.ok || !Array.isArray(data)) throw new Error("Could not load resume versions.");
      setVersions(data);
    } catch (error) {
      toast.error(errorText(error, "Could not load resume versions."));
    } finally {
      setVersionsLoading(false);
    }
  }

  async function openVersions() {
    setVersionsOpen(true);
    await loadVersions();
  }

  async function fetchVersion(versionNumber: number): Promise<ResumeVersionSnapshot> {
    const response = await fetch(
      `/api/generation/${encodeURIComponent(record.id)}/versions/${versionNumber}`
    );
    const data = await readApi<ResumeVersionSnapshot>(response);
    if (!response.ok || !data.record) throw new Error("Could not load this resume version.");
    return data;
  }

  async function viewVersion(versionNumber: number) {
    try {
      const snapshot = await fetchVersion(versionNumber);
      setViewedRecord(snapshot.record);
      setViewedVersion(snapshot.versionNumber);
      setDocument("resume");
      setPreviewAttempt((attempt) => attempt + 1);
      setVersionsOpen(false);
    } catch (error) {
      toast.error(errorText(error, "Could not open this resume version."));
    }
  }

  async function compareVersion(versionNumber: number) {
    try {
      const snapshot = await fetchVersion(versionNumber);
      setCompareRecord(snapshot.record);
      setCompareOpen(true);
      setVersionsOpen(false);
    } catch (error) {
      toast.error(errorText(error, "Could not compare this resume version."));
    }
  }

  async function restoreVersion(versionNumber: number) {
    setRestoringVersion(true);
    try {
      const response = await fetch(
        `/api/generation/${encodeURIComponent(record.id)}/versions/${versionNumber}`,
        { method: "POST" }
      );
      const restored = await readApi<GenerationRecord>(response);
      if (!response.ok || !restored.id) throw new Error("Could not restore this resume version.");
      setViewedRecord(restored);
      setViewedVersion(restored.versionNumber ?? 1);
      onRestored(restored);
      setVersionsOpen(false);
      setPreviewAttempt((attempt) => attempt + 1);
      await loadVersions();
      toast.success(`Version ${versionNumber} restored as version ${restored.versionNumber ?? 1}.`);
    } catch (error) {
      toast.error(errorText(error, "Could not restore this resume version."));
    } finally {
      setRestoringVersion(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    let objectUrl: string | null = null;

    async function loadPreview() {
      try {
        const response = await fetch(
          `/api/download/${encodeURIComponent(resumeId)}/${fileStem}.pdf?inline=1&v=${documentVersion}&version=${viewedVersion}`,
          { cache: "no-store" }
        );
        if (!response.ok) await readApi(response);

        const contentType = response.headers.get("content-type") ?? "";
        const blob = await response.blob();
        if (!blob.size || !contentType.toLowerCase().includes("application/pdf")) {
          throw new Error("The saved document did not contain a valid PDF.");
        }

        objectUrl = URL.createObjectURL(blob);
        if (cancelled) {
          URL.revokeObjectURL(objectUrl);
          objectUrl = null;
          return;
        }
        setPreview({ key: previewKey, url: objectUrl, loading: false });
      } catch (error) {
        if (!cancelled) {
          setPreview({
            key: previewKey,
            error: errorText(error, "Could not load the saved document."),
            loading: false,
          });
        }
      }
    }

    void loadPreview();
    return () => {
      cancelled = true;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [documentVersion, fileStem, previewAttempt, previewKey, resumeId, viewedVersion]);

  const previewLoading = preview.key !== previewKey || preview.loading;
  const previewError = preview.key === previewKey ? preview.error : undefined;
  const previewUrl = preview.key === previewKey ? preview.url : undefined;

  return (
    <section className="my-resumes-detail" aria-label={`${documentLabel} preview`}>
      <div className="my-resumes-detail-header">
        <div className="my-resumes-detail-heading">
          <Button type="button" variant="outline" size="sm" onClick={onBack}>
            <ArrowLeft aria-hidden="true" /> My Resumes
          </Button>
          <div>
            <h2>{viewedRecord.jobTitle || "Untitled role"}{viewedRecord.company ? ` · ${viewedRecord.company}` : ""}</h2>
            <p>
              Version {viewedVersion}
              {" · "}{viewedRecord.format === "gulf" ? "Abroad / Gulf" : "Domestic"}
              {" · "}{viewedRecord.domain}
              {" · "}{createdLabel(viewedRecord.createdAt)}
            </p>
          </div>
        </div>
        <div className="my-resumes-detail-actions">
          <Button type="button" variant="outline" size="sm" onClick={() => void openVersions()}>
            <History aria-hidden="true" /> Resume version history
          </Button>
          <Link href={`/?generation=${encodeURIComponent(record.id)}`}>
            <Button type="button" variant="outline" size="sm">
              {viewedVersion === (record.versionNumber ?? 1) ? "Continue editing" : "Edit current version"}
            </Button>
          </Link>
        </div>
      </div>

      <div className="my-resumes-document-toolbar">
        <div className="my-resumes-document-tabs" role="group" aria-label="Document to preview">
          <Button
            type="button"
            size="sm"
            variant={document === "resume" ? "default" : "outline"}
            aria-pressed={document === "resume"}
            onClick={() => setDocument("resume")}
          >
            Resume
          </Button>
          {viewedRecord.hasCoverLetter && (
            <Button
              type="button"
              size="sm"
              variant={document === "cover-letter" ? "default" : "outline"}
              aria-pressed={document === "cover-letter"}
              onClick={() => setDocument("cover-letter")}
            >
              Cover letter
            </Button>
          )}
        </div>
        <div className="my-resumes-document-downloads">
          <div className="my-resumes-zoom-controls" role="group" aria-label="Resume preview zoom">
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Zoom out"
              title="Zoom out"
              disabled={zoom <= 50}
              onClick={() => setZoom((value) => Math.max(50, value - 10))}
            >
              <ZoomOut aria-hidden="true" />
            </Button>
            <output aria-live="polite" aria-label="Current zoom">{zoom}%</output>
            <Button
              type="button"
              variant="outline"
              size="icon"
              aria-label="Zoom in"
              title="Zoom in"
              disabled={zoom >= 200}
              onClick={() => setZoom((value) => Math.min(200, value + 10))}
            >
              <ZoomIn aria-hidden="true" />
            </Button>
          </div>
          <a href={`/api/download/${record.id}/${fileStem}.pdf?version=${viewedVersion}`} download>
            <Button type="button" variant="outline" size="sm">Download PDF</Button>
          </a>
          <a href={`/api/download/${record.id}/${fileStem}.docx?version=${viewedVersion}`} download>
            <Button type="button" variant="outline" size="sm">Download DOCX</Button>
          </a>
        </div>
      </div>

      <div className="my-resumes-document-preview">
        {previewLoading && (
          <div className="my-resumes-preview-message" role="status">
            <LoaderCircle aria-hidden="true" className="animate-spin" />
            Loading saved {documentLabel.toLowerCase()}…
          </div>
        )}
        {previewError && (
          <div className="my-resumes-preview-message" role="alert">
            <p>{previewError}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => setPreviewAttempt((attempt) => attempt + 1)}>
              Retry preview
            </Button>
          </div>
        )}
        {previewUrl && (
          <iframe
            key={`${previewKey}-${zoom}`}
            src={`${previewUrl}#toolbar=0&navpanes=0&scrollbar=0&zoom=${zoom}`}
            title={`${documentLabel} PDF preview`}
          />
        )}
      </div>
      <Dialog open={versionsOpen} onOpenChange={setVersionsOpen}>
        <DialogContent className="sm:max-w-2xl">
          <DialogHeader>
            <DialogTitle>Resume version history</DialogTitle>
            <DialogDescription>
              These revisions belong only to this saved resume. Restoring creates another resume version and does not remove newer revisions. Knowledge Base snapshots are managed separately.
            </DialogDescription>
          </DialogHeader>
          <div className="max-h-[55vh] space-y-2 overflow-y-auto">
            {versionsLoading && <p role="status" className="text-sm text-muted-foreground">Loading versions…</p>}
            {!versionsLoading && versions.length === 0 && (
              <p className="text-sm text-muted-foreground">No saved versions are available.</p>
            )}
            {versions.map((version) => (
              <div key={version.versionNumber} className="flex flex-wrap items-center justify-between gap-2 rounded-md border p-3">
                <div>
                  <strong>Version {version.versionNumber}{version.current ? " · Current" : ""}</strong>
                  <p className="text-xs text-muted-foreground">
                    {createdLabel(version.savedAt)} · ATS {version.atsScore}% · {version.format === "gulf" ? "Abroad / Gulf" : "Domestic"}
                  </p>
                </div>
                <div className="flex flex-wrap gap-2">
                  <Button type="button" size="sm" variant="outline" onClick={() => void viewVersion(version.versionNumber)}>
                    View
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => void compareVersion(version.versionNumber)}>
                    Compare
                  </Button>
                  {!version.current && (
                    <Button
                      type="button"
                      size="sm"
                      disabled={restoringVersion}
                      onClick={() => void restoreVersion(version.versionNumber)}
                    >
                      {restoringVersion ? "Restoring…" : "Restore"}
                    </Button>
                  )}
                </div>
              </div>
            ))}
          </div>
        </DialogContent>
      </Dialog>
      <Dialog open={compareOpen} onOpenChange={setCompareOpen}>
        <DialogContent className="sm:max-w-6xl">
          <DialogHeader>
            <DialogTitle>Compare resume versions</DialogTitle>
            <DialogDescription>
              Version {compareRecord?.versionNumber ?? "—"} compared with current version {record.versionNumber ?? 1}.
            </DialogDescription>
          </DialogHeader>
          {compareRecord && (
            <div className="grid gap-3 md:grid-cols-2">
              {[compareRecord, record].map((item, index) => (
                <section key={`${item.id}-${index}`} className="max-h-[60vh] overflow-y-auto rounded-md border p-3">
                  <h3 className="mb-2 font-semibold">{index === 0 ? "Selected version" : "Current version"} · ATS {item.atsScore}%</h3>
                  <h4 className="text-sm font-medium">Summary</h4>
                  <p className="mb-3 whitespace-pre-wrap text-sm text-muted-foreground">{item.resolvedResume.summary || "—"}</p>
                  <h4 className="text-sm font-medium">Experience</h4>
                  <div className="mb-3 space-y-2 text-sm text-muted-foreground">
                    {item.resolvedResume.experience.map((entry, entryIndex) => (
                      <div key={`${entry.company}-${entryIndex}`}>
                        <strong className="text-foreground">{entry.title} · {entry.company}</strong>
                        <ul className="list-inside list-disc">
                          {entry.bullets.map((bullet, bulletIndex) => <li key={bulletIndex}>{bullet}</li>)}
                        </ul>
                      </div>
                    ))}
                  </div>
                  <h4 className="text-sm font-medium">Skills</h4>
                  <p className="mb-3 text-sm text-muted-foreground">
                    {item.resolvedResume.skills.map((skill) => `${skill.category}: ${skill.items}`).join("\n") || "—"}
                  </p>
                  <h4 className="text-sm font-medium">Projects</h4>
                  <p className="text-sm text-muted-foreground">
                    {item.resolvedResume.projects.map((project) => `${project.name}: ${project.text}`).join("\n") || "—"}
                  </p>
                </section>
              ))}
            </div>
          )}
        </DialogContent>
      </Dialog>
    </section>
  );
}
