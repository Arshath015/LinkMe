"use client";

import { readApi, errorText } from "@/lib/clientError";
import {
  PARTIAL_REWRITE_FALLBACK_MESSAGE,
  resumeGenerationFailureMessage,
} from "@/lib/pipeline/generation-messages";

import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  ChevronDown,
  FileText,
  LoaderCircle,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  SlidersHorizontal,
  Trash2,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Checkbox } from "@/components/ui/checkbox";
import { Badge } from "@/components/ui/badge";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { KeywordClaimer, type ClaimResult } from "@/components/app/keyword-claimer";
import { CommonLoader } from "@/components/common-loader";
import { WorkspaceNavigation } from "@/components/app/workspace-navigation";
import { notifyGroqUsageUpdated } from "@/lib/groq/usage-events";
import type {
  ConfirmedKeywordPlacementGroup,
  GenerationRecord,
  JDAnalysis,
  JDGapAnalysis,
  KnowledgeBaseEvidence,
  ResolvedResume,
  ResumeFormat,
} from "@/lib/types";
import { normalizeConfirmedKeywordPlacementGroups } from "@/lib/matching/claim-groups";
import {
  isResumeTrack,
  type KnowledgeBase,
  type KnowledgeBaseTrack,
  type ResumeTrack,
} from "@/lib/knowledge-base/types";
import {
  atsAlignmentKeywords,
  atsAlignmentCoveragePercent,
  canonicalJdKeywordKey,
  filterJdAlignmentKeywords,
  normalizeJdAnalysisKeywords,
  splitJdKeywordsByEvidence,
  uniqueJdKeywords,
} from "@/lib/jd/keywords";

/** Result of the "check ATS alignment" step, kept so generating reuses it. */
interface Analysis {
  track: ResumeTrack;
  jdText: string;
  jdAnalysis: JDAnalysis;
  /** JD keywords the Knowledge Base already backs up. */
  covered: string[];
  /** Keywords found in the Knowledge Base but not in experience or projects. */
  weak: string[];
  /** JD keywords found nowhere in the Knowledge Base. */
  missing: string[];
  /** Keywords the generation pipeline can add to Skills from Knowledge Base evidence. */
  autoIncluded?: string[];
  extractedProjects?: number;
  evidenceByKeyword?: Record<string, KnowledgeBaseEvidence[]>;
  gapAnalysis?: JDGapAnalysis;
}

type BuilderView = "builder" | "analysis" | "resume";

interface PersistedBuilderState {
  version: 1 | 2;
  view: BuilderView;
  recordId: string | null;
  resume: ResolvedResume | null;
  coverParagraphs: string[];
  dirty: boolean;
  jdText: string;
  jdFileName: string | null;
  format: ResumeFormat;
  track: ResumeTrack;
  additionalInfo: string;
  wantCoverLetter: boolean;
  analysis: Analysis | null;
  showAnalysis: boolean;
  confirmed: string[];
  confirmedPlacements?: ConfirmedKeywordPlacementGroup[];
  pendingKeywordConfirmation: boolean;
  claimedOnResume: string[];
  changedFields: string[];
  activeTab: "resume" | "cover-letter";
}

const BUILDER_STATE_KEY = "resume-builder-session-v1";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isStringArray(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === "string");
}

function isResumeTrackValue(value: unknown): value is ResumeTrack {
  return isResumeTrack(value);
}

function isResumeFormatValue(value: unknown): value is ResumeFormat {
  return value === "domestic" || value === "gulf";
}

function isResolvedResumeSnapshot(value: unknown): value is ResolvedResume {
  if (!isRecord(value)) return false;
  const contact = value.contact;
  if (!isRecord(contact)) return false;
  const contactFields = ["phone", "email", "linkedin", "github", "portfolio"];
  return (
    isResumeFormatValue(value.format) &&
    typeof value.domain === "string" &&
    typeof value.name === "string" &&
    typeof value.tagline === "string" &&
    contactFields.every((field) => typeof contact[field] === "string") &&
    (contact.portfolios === undefined ||
      (Array.isArray(contact.portfolios) &&
        contact.portfolios.every((portfolio) =>
          isRecord(portfolio) &&
          typeof portfolio.label === "string" &&
          typeof portfolio.url === "string"
        ))) &&
    typeof value.summary === "string" &&
    Array.isArray(value.experience) &&
    value.experience.every(
      (entry) =>
        isRecord(entry) &&
        typeof entry.title === "string" &&
        typeof entry.company === "string" &&
        Array.isArray(entry.bullets) &&
        isStringArray(entry.bullets)
    ) &&
    Array.isArray(value.education) &&
    Array.isArray(value.skills) &&
    value.skills.every((entry) => isRecord(entry) && typeof entry.category === "string" && typeof entry.items === "string") &&
    Array.isArray(value.projects) &&
    value.projects.every((entry) => isRecord(entry) && typeof entry.name === "string" && typeof entry.text === "string") &&
    Array.isArray(value.certifications) &&
    (value.customSections === undefined ||
      (Array.isArray(value.customSections) &&
        value.customSections.every(
          (section) =>
            isRecord(section) &&
            typeof section.title === "string" &&
            Array.isArray(section.fields) &&
            section.fields.every(
              (field) => isRecord(field) && typeof field.id === "string" && typeof field.label === "string"
            ) &&
            Array.isArray(section.entries) &&
            section.entries.every(
              (entry) =>
                isRecord(entry) &&
                Object.values(entry).every((field) => typeof field === "string")
            )
        ))) &&
    typeof value.includePublications === "boolean" &&
    typeof value.includeLeadership === "boolean"
  );
}

function isJdAnalysisSnapshot(value: unknown): value is JDAnalysis {
  const isCandidateAssessment = (assessment: unknown) =>
    isRecord(assessment) &&
    typeof assessment.keyword === "string" &&
    (assessment.status === "have" ||
      assessment.status === "partial" ||
      assessment.status === "dont-have" ||
      assessment.status === "unverified") &&
    typeof assessment.reason === "string" &&
    Array.isArray(assessment.evidence) &&
    (assessment.status !== "unverified" ||
      (
        assessment.evidence.length === 0 &&
        ["RATE_LIMITED", "TRUNCATED", "INVALID_CITATION", "TIMEOUT", "INCOMPLETE_OUTPUT", "PROVIDER_ERROR"]
          .includes(String(assessment.verificationIssue))
      )) &&
    (assessment.status === "unverified" || assessment.verificationIssue === undefined) &&
    assessment.evidence.every(
      (evidence) =>
        isRecord(evidence) &&
        typeof evidence.sourceId === "string" &&
        typeof evidence.sourceType === "string" &&
        typeof evidence.sourceLabel === "string" &&
        typeof evidence.quote === "string"
    );
  return (
    isRecord(value) &&
    typeof value.jobTitle === "string" &&
    typeof value.company === "string" &&
    typeof value.location === "string" &&
    typeof value.isRemote === "boolean" &&
    (value.region === "domestic" || value.region === "gulf" || value.region === "other-international") &&
    isStringArray(value.responsibilities) &&
    isStringArray(value.requiredSkills) &&
    isStringArray(value.preferredSkills) &&
    isStringArray(value.atsKeywords) &&
    (value.candidateKeywordAssessments === undefined ||
      (Array.isArray(value.candidateKeywordAssessments) &&
        value.candidateKeywordAssessments.every(isCandidateAssessment))) &&
    typeof value.seniorityLevel === "string" &&
    typeof value.summary === "string"
  );
}

function isAnalysisSnapshot(value: unknown): value is Analysis {
  return (
    isRecord(value) &&
    isResumeTrackValue(value.track) &&
    typeof value.jdText === "string" &&
    isJdAnalysisSnapshot(value.jdAnalysis) &&
    isStringArray(value.covered) &&
    isStringArray(value.weak) &&
    isStringArray(value.missing) &&
    (value.autoIncluded === undefined || isStringArray(value.autoIncluded)) &&
    (value.extractedProjects === undefined ||
      (typeof value.extractedProjects === "number" && Number.isInteger(value.extractedProjects)))
  );
}

function isPersistedBuilderState(value: unknown): value is PersistedBuilderState {
  return (
    isRecord(value) &&
    (value.version === 1 || value.version === 2) &&
    (value.view === "builder" || value.view === "analysis" || value.view === "resume") &&
    (value.recordId === null || typeof value.recordId === "string") &&
    (value.resume === null || isResolvedResumeSnapshot(value.resume)) &&
    isStringArray(value.coverParagraphs) &&
    typeof value.dirty === "boolean" &&
    typeof value.jdText === "string" &&
    (value.jdFileName === null || typeof value.jdFileName === "string") &&
    isResumeFormatValue(value.format) &&
    isResumeTrackValue(value.track) &&
    typeof value.additionalInfo === "string" &&
    typeof value.wantCoverLetter === "boolean" &&
    (value.analysis === null || isAnalysisSnapshot(value.analysis)) &&
    typeof value.showAnalysis === "boolean" &&
    isStringArray(value.confirmed) &&
    (value.confirmedPlacements === undefined || Array.isArray(value.confirmedPlacements)) &&
    typeof value.pendingKeywordConfirmation === "boolean" &&
    isStringArray(value.claimedOnResume) &&
    isStringArray(value.changedFields) &&
    (value.activeTab === "resume" || value.activeTab === "cover-letter")
  );
}

function cloneResume(r: ResolvedResume): ResolvedResume {
  return JSON.parse(JSON.stringify(r));
}

/** Stored missing keywords are lowercased; show them the way the job wrote them. */
function displayKeywords(keywords: string[], jd: JDAnalysis): string[] {
  const original = new Map<string, string>();
  for (const k of [...jd.requiredSkills, ...jd.atsKeywords]) {
    const key = canonicalJdKeywordKey(k);
    if (key && !original.has(key)) original.set(key, k.trim());
  }
  return uniqueJdKeywords(keywords).map((k) => original.get(canonicalJdKeywordKey(k)) ?? k);
}

function hasCompleteCandidateKeywordAssessment(jdAnalysis: JDAnalysis): boolean {
  const assessments = jdAnalysis.candidateKeywordAssessments ?? [];
  if (assessments.length === 0) return false;
  const assessmentKeys = new Set(assessments.map((assessment) => canonicalJdKeywordKey(assessment.keyword)));
  const expectedKeys = atsAlignmentKeywords(jdAnalysis).map(canonicalJdKeywordKey);
  return assessmentKeys.size === expectedKeys.length && expectedKeys.every((key) => assessmentKeys.has(key));
}

function normalizeAnalysisSnapshot(value: Analysis): Analysis {
  const jdAnalysis = normalizeJdAnalysisKeywords(value.jdAnalysis);
  const assessments = jdAnalysis.candidateKeywordAssessments ?? [];
  const hasCompleteAssessment = hasCompleteCandidateKeywordAssessment(jdAnalysis);
  const covered = hasCompleteAssessment
    ? assessments.filter((assessment) => assessment.status === "have").map((assessment) => assessment.keyword)
    : filterJdAlignmentKeywords(value.covered, jdAnalysis);
  const coveredKeys = new Set(covered.map(canonicalJdKeywordKey));
  const weak = hasCompleteAssessment
    ? assessments
        .filter((assessment) => assessment.status === "partial")
        .map((assessment) => assessment.keyword)
    : filterJdAlignmentKeywords(value.weak, jdAnalysis).filter(
        (keyword) => !coveredKeys.has(canonicalJdKeywordKey(keyword))
      );
  const weakKeys = new Set(weak.map(canonicalJdKeywordKey));
  const missing = hasCompleteAssessment
    ? assessments
        .filter((assessment) => assessment.status === "dont-have")
        .map((assessment) => assessment.keyword)
    : filterJdAlignmentKeywords(value.missing, jdAnalysis).filter(
        (keyword) => !coveredKeys.has(canonicalJdKeywordKey(keyword)) && !weakKeys.has(canonicalJdKeywordKey(keyword))
      );
  const gapAnalysis = value.gapAnalysis
    ? {
        ...value.gapAnalysis,
        requiredSkills: value.gapAnalysis.requiredSkills.filter(
          (item) => filterJdAlignmentKeywords([item.requirement], jdAnalysis).length > 0
        ),
        preferredSkills: value.gapAnalysis.preferredSkills.filter(
          (item) =>
            jdAnalysis.preferredSkills.some(
              (keyword) => canonicalJdKeywordKey(keyword) === canonicalJdKeywordKey(item.requirement)
            )
        ),
        responsibilities: [],
      }
    : undefined;
  const evidenceByKeyword = value.evidenceByKeyword
    ? Object.fromEntries(
        Object.entries(value.evidenceByKeyword).filter(
          ([keyword]) =>
            filterJdAlignmentKeywords([keyword], jdAnalysis).length > 0 ||
            jdAnalysis.preferredSkills.some(
              (preferred) => canonicalJdKeywordKey(preferred) === canonicalJdKeywordKey(keyword)
            )
        )
      )
    : undefined;
  return {
    ...value,
    jdAnalysis,
    covered,
    weak,
    missing,
    autoIncluded: filterJdAlignmentKeywords(value.autoIncluded ?? [], jdAnalysis).filter((keyword) =>
      !hasCompleteAssessment ||
      assessments.some(
        (assessment) =>
          canonicalJdKeywordKey(assessment.keyword) === canonicalJdKeywordKey(keyword) &&
          (assessment.status === "have" || assessment.status === "partial")
      )
    ),
    evidenceByKeyword,
    gapAnalysis,
  };
}

function normalizeGenerationRecord(value: GenerationRecord): GenerationRecord {
  const jdAnalysis = normalizeJdAnalysisKeywords(value.jdAnalysis);
  const confirmedKeywords = value.confirmedKeywords
    ? filterJdAlignmentKeywords(value.confirmedKeywords, jdAnalysis)
    : undefined;
  return {
    ...value,
    jdAnalysis,
    missingKeywords: filterJdAlignmentKeywords(value.missingKeywords, jdAnalysis),
    ...(confirmedKeywords ? { confirmedKeywords } : {}),
    ...(value.confirmedKeywordPlacements
      ? {
          confirmedKeywordPlacements: normalizeConfirmedKeywordPlacementGroups(
            value.confirmedKeywordPlacements,
            confirmedKeywords ?? []
          ),
        }
      : {}),
    atsScore: Math.min(100, Math.max(0, Math.round(value.atsScore))),
  };
}

function SectionLabel({ children }: { children: React.ReactNode }) {
  return <Label className="text-xs font-medium tracking-wide text-muted-foreground uppercase">{children}</Label>;
}

function isKeywordFallback(analysis: JDAnalysis | null | undefined): boolean {
  return analysis?.summary.startsWith("Basic keyword analysis:") ?? false;
}

function RequirementEvidence({ evidence }: { evidence: KnowledgeBaseEvidence[] }) {
  if (evidence.length === 0) {
    return <p className="mt-1 text-xs text-muted-foreground">No supporting Knowledge Base evidence found.</p>;
  }
  return (
    <ul className="mt-1 flex flex-col gap-1">
      {evidence.map((item) => (
        <li key={item.id} className="text-xs">
          <strong>{item.sourceLabel}</strong>
          <span className="text-muted-foreground">
            {" "}({item.sourceType.replace("-", " ")}{item.strength === "related" ? ", partial evidence" : ""})
          </span>
          <p className="mt-0.5 whitespace-pre-wrap">{item.text}</p>
          {(item.relatedProjectLabels?.length ?? 0) > 0 && (
            <p className="mt-0.5 text-muted-foreground">Linked projects: {item.relatedProjectLabels?.join(", ")}</p>
          )}
          {(item.relatedExperienceLabels?.length ?? 0) > 0 && (
            <p className="mt-0.5 text-muted-foreground">
              Linked experience: {item.relatedExperienceLabels?.join(", ")}
            </p>
          )}
        </li>
      ))}
    </ul>
  );
}

function RequirementGapReview({ gap }: { gap: JDGapAnalysis }) {
  const groups = [
    ["Required skills", gap.requiredSkills],
    ["Preferred skills", gap.preferredSkills],
    ["Education", gap.education],
    ["Certifications", gap.certifications],
  ] as const;
  const total = groups.reduce((count, [, items]) => count + items.length, 0) + Number(Boolean(gap.yearsExperience));
  if (total === 0) return null;
  return (
    <details className="generator-jd-details">
      <summary>Requirement evidence and gaps</summary>
      <div>
        {gap.yearsExperience && (
          <div className="mb-3">
            <strong>
              Years of experience: {gap.yearsExperience.estimatedYears} estimated / {gap.yearsExperience.requiredYears} required
            </strong>
            <Badge variant="outline" className="ml-2">{gap.yearsExperience.status}</Badge>
            <RequirementEvidence evidence={gap.yearsExperience.evidence} />
          </div>
        )}
        {groups.map(([label, items]) => items.length > 0 && (
          <section key={label} className="mb-3">
            <h4 className="text-sm font-semibold">{label}</h4>
            <ul className="mt-1 flex flex-col gap-2">
              {items.map((item, index) => (
                <li key={`${label}-${index}-${item.requirement}`}>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="text-sm">{item.requirement}</span>
                    <Badge variant="outline">{item.status}</Badge>
                  </div>
                  <RequirementEvidence evidence={item.evidence} />
                </li>
              ))}
            </ul>
          </section>
        ))}
        <p className="text-xs text-muted-foreground">
          Candidate skill statuses compare this job&apos;s requirements with saved source facts; &quot;not documented&quot; does not prove a skill is absent outside the Knowledge Base. Years are estimated from non-overlapping dated experience and may include roles unrelated to this job.
        </p>
      </div>
    </details>
  );
}

export function ResumeBuilderApp({ generationId }: { generationId: string | null }) {
  const [jdText, setJdText] = useState("");
  const [jdFile, setJdFile] = useState<File | null>(null);
  const [format, setFormat] = useState<ResumeFormat>("domestic");
  const [track, setTrack] = useState<ResumeTrack>("core-ai");
  const [tracks, setTracks] = useState<KnowledgeBaseTrack[]>([
    { id: "core-ai", label: "Core AI" },
  ]);
  const resumeTypeLabel = (id?: string) =>
    tracks.find((item) => item.id === id)?.label ?? "Core AI";
  const [additionalInfo, setAdditionalInfo] = useState("");
  const [wantCoverLetter, setWantCoverLetter] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [previewVersion, setPreviewVersion] = useState(0);
  const [sessionRestored, setSessionRestored] = useState(false);
  const [accountScope, setAccountScope] = useState<string | null>(null);
  const storageErrorNotifiedRef = useRef(false);

  const [record, setRecord] = useState<GenerationRecord | null>(null);
  const [resume, setResume] = useState<ResolvedResume | null>(null);
  const [editorKnowledgeBase, setEditorKnowledgeBase] = useState<{
    track: ResumeTrack;
    value: KnowledgeBase;
  } | null>(null);
  const [coverParagraphs, setCoverParagraphs] = useState<string[]>([]);
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [syncKnowledgeBase, setSyncKnowledgeBase] = useState(false);

  const handledRequestedGenerationRef = useRef<string | null>(null);
  // Step 1 (before any resume exists): the job's ATS alignment against the
  // Knowledge Base, and the missing keywords the user confirmed they have.
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [confirmed, setConfirmed] = useState<string[]>([]);
  const [confirmedPlacements, setConfirmedPlacements] = useState<ConfirmedKeywordPlacementGroup[]>([]);
  const [pendingKeywordConfirmation, setPendingKeywordConfirmation] = useState(false);
  // Keywords confirmed from the ATS card of the resume currently open.
  const [claimedOnResume, setClaimedOnResume] = useState<string[]>([]);
  const [applyingSuggestions, setApplyingSuggestions] = useState(false);
  const [evidenceCandidates, setEvidenceCandidates] = useState<KnowledgeBaseEvidence[]>([]);
  const [selectedEvidenceKeys, setSelectedEvidenceKeys] = useState<string[]>([]);
  // Editor fields changed by "Apply to resume", highlighted until saved.
  const [changedFields, setChangedFields] = useState<Set<string>>(new Set());
  const [activeTab, setActiveTab] = useState<"resume" | "cover-letter">("resume");
  const [workspaceSidebarCollapsed, setWorkspaceSidebarCollapsed] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const jdTextareaRef = useRef<HTMLTextAreaElement>(null);
  const buildAccordionRef = useRef<HTMLDetailsElement>(null);

  useEffect(() => {
    let cancelled = false;
    async function restoreSession() {
      await Promise.resolve();
      if (cancelled) return;
      try {
        const accountResponse = await fetch("/api/account");
        const accountData = await readApi<{ dataScope: string }>(accountResponse);
        if (cancelled) return;
        const tracksResponse = await fetch("/api/knowledge-base/tracks");
        const availableTracks = await readApi<KnowledgeBaseTrack[]>(tracksResponse);
        if (!Array.isArray(availableTracks) || availableTracks.length === 0) {
          throw new Error("No Knowledge Base types are available for this account.");
        }
        setTracks(availableTracks);
        const defaultTrack = availableTracks[0].id;
        setTrack(defaultTrack);
        if (
          accountData.dataScope !== "legacy" &&
          !/^[\da-f-]{36}$/i.test(accountData.dataScope)
        ) {
          throw new Error("The account session is invalid. Please sign in again.");
        }
        setAccountScope(accountData.dataScope);
        const stateKey = accountData.dataScope === "legacy"
          ? BUILDER_STATE_KEY
          : `${BUILDER_STATE_KEY}:${accountData.dataScope}`;
        const storedJson = window.sessionStorage.getItem(stateKey);
        if (storedJson) {
          let parsed: unknown;
          try {
            parsed = JSON.parse(storedJson);
          } catch {
            window.sessionStorage.removeItem(stateKey);
            throw new Error("The saved workspace could not be read. A new workspace has been started.");
          }
          if (!isPersistedBuilderState(parsed)) {
            window.sessionStorage.removeItem(stateKey);
            throw new Error("The saved workspace is no longer compatible. A new workspace has been started.");
          }

          const saved = parsed;
          const restoredTrack = availableTracks.some((item) => item.id === saved.track)
            ? saved.track
            : defaultTrack;
          const normalizedAnalysis = saved.analysis ? normalizeAnalysisSnapshot(saved.analysis) : null;
          const restoredAnalysis =
            saved.view === "resume" ||
            restoredTrack !== saved.track ||
            saved.analysis?.track !== restoredTrack ||
            (saved.version === 1 && saved.view === "analysis")
              ? null
              : normalizedAnalysis;
          setJdText(restoredAnalysis?.jdText ?? saved.jdText);
          setJdFile(null);
          setFormat(saved.format);
          setTrack(restoredTrack);
          setAdditionalInfo(saved.additionalInfo);
          setWantCoverLetter(saved.wantCoverLetter);
          setAnalysis(restoredAnalysis);
          setConfirmed(
            restoredAnalysis && restoredAnalysis.jdAnalysis
              ? filterJdAlignmentKeywords(saved.confirmed, restoredAnalysis.jdAnalysis)
              : []
          );
          setConfirmedPlacements(
            restoredAnalysis
              ? normalizeConfirmedKeywordPlacementGroups(saved.confirmedPlacements, saved.confirmed)
              : []
          );
          setPendingKeywordConfirmation(false);
          setShowAnalysis(saved.view === "analysis" && Boolean(restoredAnalysis));
          setClaimedOnResume(saved.claimedOnResume);
          setActiveTab(saved.activeTab);

          if (saved.pendingKeywordConfirmation) {
            toast.info("Unconfirmed keyword selections were cleared. Select them again to continue.");
          }
          if (saved.version === 1 && saved.view === "analysis") {
            toast.info("Please analyze this job again to apply the updated automatic skill review.");
          } else if (saved.jdFileName && !restoredAnalysis && saved.view !== "resume") {
            toast.info("Please reselect the uploaded job-description file to continue.");
          }

          if (saved.view === "resume" && saved.recordId) {
            const response = await fetch(`/api/generation/${encodeURIComponent(saved.recordId)}`);
            const restoredRecord = normalizeGenerationRecord(await readApi<GenerationRecord>(response));
            if (cancelled) return;
            const nextResume = saved.dirty && saved.resume ? cloneResume(saved.resume) : cloneResume(restoredRecord.resolvedResume);
            setRecord(restoredRecord);
            setResume(nextResume);
            setCoverParagraphs(
              saved.dirty ? [...saved.coverParagraphs] : [...restoredRecord.coverLetterParagraphs]
            );
            setDirty(saved.dirty && Boolean(saved.resume));
            setClaimedOnResume(saved.claimedOnResume);
            setChangedFields(saved.dirty ? new Set(saved.changedFields) : new Set());
            setAnalysis(null);
            setConfirmed([]);
            setConfirmedPlacements([]);
            setPendingKeywordConfirmation(false);
            setShowAnalysis(false);
            setActiveTab(
              saved.activeTab === "cover-letter" && restoredRecord.hasCoverLetter ? "cover-letter" : "resume"
            );
            setPreviewVersion((version) => version + 1);
          }
        }
      } catch (error) {
        if (!cancelled) toast.error(errorText(error, "Could not restore the previous workspace."));
      } finally {
        if (!cancelled) setSessionRestored(true);
      }
    }

    void restoreSession();
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!sessionRestored || !accountScope) return;
    const stateKey = accountScope === "legacy"
      ? BUILDER_STATE_KEY
      : `${BUILDER_STATE_KEY}:${accountScope}`;
    const view: BuilderView = showAnalysis && analysis ? "analysis" : record && resume ? "resume" : "builder";
    const saved: PersistedBuilderState = {
      version: 2,
      view,
      recordId: view === "resume" ? record?.id ?? null : null,
      resume: view === "resume" ? resume : null,
      coverParagraphs,
      dirty: view === "resume" && dirty,
      jdText: analysis?.jdText ?? jdText,
      jdFileName: jdFile?.name ?? null,
      format,
      track,
      additionalInfo,
      wantCoverLetter,
      analysis,
      showAnalysis,
      confirmed,
      confirmedPlacements,
      pendingKeywordConfirmation,
      claimedOnResume,
      changedFields: [...changedFields],
      activeTab,
    };
    try {
      window.sessionStorage.setItem(stateKey, JSON.stringify(saved));
      storageErrorNotifiedRef.current = false;
    } catch (error) {
      if (!storageErrorNotifiedRef.current) {
        storageErrorNotifiedRef.current = true;
        toast.error(errorText(error, "Could not save this workspace for page reload."));
      }
    }
  }, [
    sessionRestored,
    accountScope,
    record,
    resume,
    coverParagraphs,
    dirty,
    jdText,
    jdFile,
    format,
    track,
    additionalInfo,
    wantCoverLetter,
    analysis,
    showAnalysis,
    confirmed,
    confirmedPlacements,
    pendingKeywordConfirmation,
    claimedOnResume,
    changedFields,
    activeTab,
  ]);

  const refreshPreview = useCallback(() => {
    setPreviewVersion((version) => version + 1);
  }, []);

  /** The analysis belongs to one job description; changing the JD discards it. */
  const resetAnalysis = useCallback(() => {
    setAnalysis(null);
    setConfirmed([]);
    setConfirmedPlacements([]);
    setPendingKeywordConfirmation(false);
    setShowAnalysis(false);
  }, []);

  const startNewResume = useCallback(() => {
    if (generating || analyzing || saving || applyingSuggestions) return;
    if (dirty && !window.confirm("Discard your unsaved resume edits and start a new resume?")) return;

    setJdText("");
    setJdFile(null);
    if (fileInputRef.current) fileInputRef.current.value = "";
    setAdditionalInfo("");
    setWantCoverLetter(false);
    setRecord(null);
    setResume(null);
    setEditorKnowledgeBase(null);
    setCoverParagraphs([]);
    setDirty(false);
    setSyncKnowledgeBase(false);
    setClaimedOnResume([]);
    setEvidenceCandidates([]);
    setSelectedEvidenceKeys([]);
    setChangedFields(new Set());
    setActiveTab("resume");
    setWorkspaceSidebarCollapsed(false);
    resetAnalysis();
    refreshPreview();
    window.history.replaceState(null, "", window.location.pathname);
    if (buildAccordionRef.current) buildAccordionRef.current.open = true;
    window.requestAnimationFrame(() => jdTextareaRef.current?.focus());
  }, [
    analyzing,
    applyingSuggestions,
    dirty,
    generating,
    refreshPreview,
    resetAnalysis,
    saving,
  ]);

  const loadRecord = useCallback((recordData: GenerationRecord) => {
    const r = normalizeGenerationRecord(recordData);
    const recordTrack = r.track ?? r.resolvedResume.track ?? "core-ai";
    setTrack(recordTrack);
    setFormat(r.format);
    refreshPreview();
    setRecord(r);
    setResume(cloneResume(r.resolvedResume));
    setCoverParagraphs([...r.coverLetterParagraphs]);
    setDirty(false);
    setSyncKnowledgeBase(false);
    setClaimedOnResume([]);
    resetAnalysis();
    setChangedFields(new Set());
    setEvidenceCandidates([]);
    setSelectedEvidenceKeys([]);
    setActiveTab("resume");
  }, [refreshPreview, resetAnalysis]);

  const activeRecordId = record?.id;
  const editorTrack = record?.track ?? track;
  useEffect(() => {
    let cancelled = false;
    if (!activeRecordId) return;

    fetch(`/api/knowledge-base?track=${editorTrack}`)
      .then(async (response) => {
        const knowledgeBase = await readApi<KnowledgeBase>(response);
        if (!cancelled) setEditorKnowledgeBase({ track: editorTrack, value: knowledgeBase });
      })
      .catch((error) => {
        if (!cancelled) toast.error(errorText(error, "Could not load Knowledge Base content for editing."));
      });

    return () => {
      cancelled = true;
    };
  }, [activeRecordId, editorTrack]);

  function selectResumeTrack(nextTrack: ResumeTrack) {
    if (nextTrack === track) return;
    setTrack(nextTrack);
    resetAnalysis();
  }

  /** Step 1: analyze the job and show its ATS alignment before generating anything. */
  async function onAnalyze() {
    if (!jdText.trim() && !jdFile) {
      toast.error("Paste a job description or upload a file first.");
      return;
    }
    setAnalyzing(true);
    try {
      const fd = new FormData();
      if (jdText.trim()) fd.set("jdText", jdText.trim());
      if (jdFile) fd.set("jdFile", jdFile);
      fd.set("track", track);
      const res = await fetch("/api/analyze", { method: "POST", body: fd });
      const data = await readApi(res);
      if (!res.ok) {
        toast.error(data.error || "Could not analyze the job description.");
        return;
      }
      const result = data as Analysis;
      setAnalysis(normalizeAnalysisSnapshot({
        ...result,
        autoIncluded: result.autoIncluded ?? [],
        extractedProjects: result.extractedProjects ?? 0,
      }));
      setConfirmed([]);
      setConfirmedPlacements([]);
      setPendingKeywordConfirmation(false);
      setShowAnalysis(true);
      if ((result.extractedProjects ?? 0) > 0) {
        toast.success(
          `Linked ${result.extractedProjects} project${result.extractedProjects === 1 ? "" : "s"} from experience evidence.`
        );
      }
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      notifyGroqUsageUpdated();
      setAnalyzing(false);
    }
  }

  /** Step 2: generate once, reusing the analysis and the confirmed keywords. */
  async function onGenerate() {
    if (!analysis) {
      onAnalyze();
      return;
    }
    setGenerating(true);
    setEvidenceCandidates([]);
    setSelectedEvidenceKeys([]);
    try {
      const fd = new FormData();
      fd.set("jdText", analysis.jdText);
      fd.set("jdAnalysis", JSON.stringify(analysis.jdAnalysis));
      fd.set("track", track);
      fd.set("analysisTrack", analysis.track);
      fd.set("confirmedKeywords", JSON.stringify(confirmed));
      fd.set("confirmedKeywordPlacements", JSON.stringify(confirmedPlacements));
      fd.set("format", format);
      if (additionalInfo.trim()) fd.set("additionalInfo", additionalInfo.trim());
      fd.set("generateCoverLetter", String(wantCoverLetter));

      const res = await fetch("/api/generate", { method: "POST", body: fd });
      const data = await readApi(res);
      if (!res.ok) {
        toast.error(resumeGenerationFailureMessage(data.code) || data.error || "Generation failed.");
        return;
      }
      const generated = data as GenerationRecord;
      loadRecord(generated);
      toast.success(
        generated.generationOutcome === "RESUME_PARTIAL_FALLBACK"
          ? PARTIAL_REWRITE_FALLBACK_MESSAGE
          : wantCoverLetter
            ? "Resume and cover letter generated."
            : "Resume generated."
      );
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      notifyGroqUsageUpdated();
      setGenerating(false);
    }
  }

  /** "a", "a and b", "a, b and c" - for messages. */
  function listKeywords(items: string[]): string {
    if (items.length <= 1) return items.join("");
    return `${items.slice(0, -1).join(", ")} and ${items[items.length - 1]}`;
  }

  function onConfirmedBeforeGenerating(results: ClaimResult[]) {
    const keywords = uniqueJdKeywords(results.flatMap((result) => result.keywords));
    const placementGroups = results.flatMap((result) => result.placementGroup ? [result.placementGroup] : []);
    setConfirmed((previous) => [
      ...previous,
      ...keywords.filter(
        (keyword) => !previous.some((item) => canonicalJdKeywordKey(item) === canonicalJdKeywordKey(keyword))
      ),
    ]);
    setConfirmedPlacements((previous) =>
      normalizeConfirmedKeywordPlacementGroups([...previous, ...placementGroups])
    );
    toast.success(`${listKeywords(keywords)} saved to your Knowledge Base and will be considered for the resume.`);
  }

  /**
   * Skills confirmed from the ATS card of an open resume: they are already
   * saved to the Knowledge Base, so mirror them onto this resume - the
   * reworded bullet or project if it is on the page, and the skills lines -
   * as unsaved edits.
   */
  function onConfirmedOnResume(results: ClaimResult[]) {
    const keywords = uniqueJdKeywords(results.flatMap((result) => result.keywords));
    const placementGroups = results.flatMap((result) => result.placementGroup ? [result.placementGroup] : []);
    setClaimedOnResume((previous) => [
      ...previous,
      ...keywords.filter(
        (keyword) => !previous.some((item) => canonicalJdKeywordKey(item) === canonicalJdKeywordKey(keyword))
      ),
    ]);
    setRecord((previous) =>
      previous
        ? {
            ...previous,
            confirmedKeywordPlacements: normalizeConfirmedKeywordPlacementGroups(
              [...(previous.confirmedKeywordPlacements ?? []), ...placementGroups],
              [...(previous.confirmedKeywords ?? []), ...keywords]
            ),
          }
        : previous
    );
    if (!resume) return;
    const next = cloneResume(resume);
    const changed = new Set(changedFields);

    for (const result of results) {
      if (result.oldText && result.newText && result.oldText !== result.newText) {
        const old = result.oldText.trim();
        next.experience.forEach((exp, ei) =>
          exp.bullets.forEach((bullet, bi) => {
            if (bullet.trim() === old) {
              exp.bullets[bi] = result.newText!;
              changed.add(`exp-${ei}-${bi}`);
            }
          })
        );
        next.projects.forEach((project, pi) => {
          if (project.text.trim() === old) {
            project.text = result.newText!;
            changed.add(`proj-${pi}`);
          }
        });
      }

      for (const keyword of result.keywords) {
        const key = keyword.toLowerCase();
        if (next.skills.some((skill) => skill.items.toLowerCase().includes(key))) continue;
        let si = next.skills.findIndex((skill) => skill.category === result.skillCategories[keyword]);
        if (si < 0) si = next.skills.length - 1;
        if (si < 0) continue;
        const items = next.skills[si].items.trim().replace(/[,;.]+$/, "");
        next.skills[si].items = items ? `${items}, ${keyword}` : keyword;
        changed.add(`skill-${si}`);
      }
    }

    setResume(next);
    setChangedFields(changed);
    setDirty(true);
    toast.success(
      `${listKeywords(keywords)} saved to your Knowledge Base and added to this resume. Click Save changes to update the PDF.`,
      { duration: 9000 }
    );
  }

  const loadHistoryItem = useCallback(async (id: string) => {
    try {
      const res = await fetch(`/api/generation/${encodeURIComponent(id)}`);
      const loaded = await readApi<GenerationRecord>(res);
      loadRecord(loaded);
      window.history.replaceState(null, "", window.location.pathname);
    } catch (error) {
      toast.error(errorText(error, "Could not load that generation."));
    }
  }, [loadRecord]);

  useEffect(() => {
    if (!sessionRestored || !generationId || handledRequestedGenerationRef.current === generationId) return;
    handledRequestedGenerationRef.current = generationId;
    void loadHistoryItem(generationId);
  }, [sessionRestored, generationId, loadHistoryItem]);

  async function onSaveEdits() {
    if (!record || !resume) return;
    setSaving(true);
    try {
      const res = await fetch(`/api/generation/${record.id}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          resolvedResume: resume,
          coverLetterParagraphs: coverParagraphs,
          confirmedKeywords: [...new Set([...(record.confirmedKeywords ?? []), ...claimedOnResume])],
          confirmedKeywordPlacements: normalizeConfirmedKeywordPlacementGroups(
            record.confirmedKeywordPlacements,
            [...(record.confirmedKeywords ?? []), ...claimedOnResume]
          ),
          syncKnowledgeBase,
        }),
      });
      const data = await readApi<GenerationRecord & {
        error?: string;
        knowledgeBaseSync?: { updated: number; skipped: string[] };
        knowledgeBaseSyncError?: string;
      }>(res);
      if (!res.ok) {
        toast.error(data.error || "Could not save changes.");
        return;
      }
      setRecord(data as GenerationRecord);
      // The server may have squeezed the text to keep the resume within two
      // pages, so show what was actually saved.
      setResume(cloneResume(data.resolvedResume));
      refreshPreview();
      setDirty(false);
      setSyncKnowledgeBase(false);
      setClaimedOnResume([]);
      setChangedFields(new Set());
      if (data.knowledgeBaseSyncError) {
        toast.error(`Resume saved, but Knowledge Base synchronization failed: ${data.knowledgeBaseSyncError}`);
      } else if (data.knowledgeBaseSync) {
        const { updated, skipped } = data.knowledgeBaseSync;
        if (skipped.length) {
          toast.info(`Resume saved. ${updated} Knowledge Base change(s) synchronized; ${skipped.length} item(s) were skipped. ${skipped.join(" ")}`, {
            duration: 12000,
          });
        } else {
          toast.success(`Resume saved. ${updated} Knowledge Base change(s) synchronized.`);
        }
      } else {
        toast.success("Changes saved and documents updated.");
      }
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setSaving(false);
    }
  }

  async function onApplySuggestions() {
    if (!record || !resume) return;
    setApplyingSuggestions(true);
    try {
      const res = await fetch("/api/ats-apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: record.id, resume }),
      });
      const data = await readApi<{
        resolvedResume: ResolvedResume;
        applied?: string[];
        gaps?: string[];
        evidenceCandidates?: KnowledgeBaseEvidence[];
      }>(res);
      if (!res.ok) {
        toast.error((data as { error?: string }).error || "Could not apply suggestions.");
        return;
      }
      const next = data.resolvedResume;
      const applied: string[] = data.applied ?? [];
      const gaps: string[] = data.gaps ?? [];
      const candidates = data.evidenceCandidates ?? [];
      setEvidenceCandidates(candidates);
      setSelectedEvidenceKeys([]);
      const list = (items: string[]) => items.slice(0, 8).join(", ") + (items.length > 8 ? `, +${items.length - 8} more` : "");

      const changed = new Set<string>();
      if (next.summary !== resume.summary) changed.add("summary");
      next.experience.forEach((exp, ei) =>
        exp.bullets.forEach((b, bi) => {
          if (b !== resume.experience[ei]?.bullets[bi]) changed.add(`exp-${ei}-${bi}`);
        })
      );
      next.skills.forEach((sk, si) => {
        if (sk.items !== resume.skills[si]?.items) changed.add(`skill-${si}`);
      });
      next.projects.forEach((p, pi) => {
        if (p.text !== resume.projects[pi]?.text) changed.add(`proj-${pi}`);
      });

      if (changed.size === 0) {
        if (candidates.length > 0) {
          toast.info(`Found ${candidates.length} Knowledge Base evidence record${candidates.length === 1 ? "" : "s"}. Review and approve the sources below.`);
          return;
        }
        if (gaps.length === 0) {
          toast.info("Your current resume content already covers the missing keywords.");
          return;
        }
        toast.info(
          `Nothing was changed. Your resume shows no experience with: ${list(gaps)}. If you do have it, add it in the Knowledge Base and generate again.`,
          { duration: 12000 }
        );
        return;
      }
      setResume(next);
      setChangedFields(changed);
      setDirty(true);
      toast.success(
        `Added to your skills: ${list(applied)}. Review the highlighted changes, then click Save changes.` +
          (candidates.length ? ` ${candidates.length} more Knowledge Base source${candidates.length === 1 ? " is" : "s are"} available for approval below.` : "") +
          (gaps.length ? ` Not added (no such experience on your resume): ${list(gaps)}.` : ""),
        { duration: 15000 }
      );
    } catch (err) {
      toast.error(errorText(err));
    } finally {
      setApplyingSuggestions(false);
    }
  }

  async function onApproveEvidence() {
    if (!record || !resume) return;
    const selections = evidenceCandidates.filter((item) => selectedEvidenceKeys.includes(`${item.keyword}::${item.id}`));
    if (selections.length === 0) return;
    setApplyingSuggestions(true);
    try {
      const res = await fetch("/api/ats-apply", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          id: record.id,
          resume,
          approvedEvidence: selections.map(({ id, keyword }) => ({ id, keyword })),
        }),
      });
      const data = await readApi<{
        resolvedResume: ResolvedResume;
        applied?: string[];
        gaps?: string[];
      }>(res);
      if (!res.ok) {
        toast.error((data as { error?: string }).error || "Could not add the selected evidence.");
        return;
      }

      const next = data.resolvedResume;
      const changed = new Set<string>();
      next.experience.forEach((experience, experienceIndex) =>
        experience.bullets.forEach((bullet, bulletIndex) => {
          if (!resume.experience[experienceIndex]?.bullets.includes(bullet)) {
            changed.add(`exp-${experienceIndex}-${bulletIndex}`);
          }
        })
      );
      next.projects.forEach((project, projectIndex) => {
        if (!resume.projects.some((item) => item.name === project.name && item.text === project.text)) {
          changed.add(`proj-${projectIndex}`);
        }
      });
      next.skills.forEach((skill, skillIndex) => {
        if (skill.items !== resume.skills.find((item) => item.category === skill.category)?.items) {
          changed.add(`skill-${skillIndex}`);
        }
      });
      setResume(next);
      setChangedFields(changed);
      setDirty(true);
      setEvidenceCandidates([]);
      setSelectedEvidenceKeys([]);
      toast.success(
        `Added the approved Knowledge Base evidence: ${selections.map((item) => item.keyword).join(", ")}. Review the resume and save changes.` +
          ((data.gaps?.length ?? 0) > 0 ? ` Still not detected: ${data.gaps?.join(", ")}.` : "")
      );
    } catch (err) {
      toast.error(errorText(err, "Could not add the selected evidence."));
    } finally {
      setApplyingSuggestions(false);
    }
  }

  function updateResume(updater: (r: ResolvedResume) => void) {
    setResume((prev) => {
      if (!prev) return prev;
      const next = cloneResume(prev);
      updater(next);
      return next;
    });
    setDirty(true);
  }

  const atsPanel = (
      <Card className="generator-ats-card">
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div>
              <CardTitle className="text-base">
                {isKeywordFallback(showAnalysis ? analysis?.jdAnalysis : record?.jdAnalysis)
                  ? "Keyword coverage (basic analysis)"
                  : "ATS alignment"}
              </CardTitle>
              <CardDescription>
                {analysis && showAnalysis
                  ? `${analysis.covered.length} have, ${analysis.weak.length} partially have, ${analysis.missing.length} not documented`
                  : record
                    ? `${record.jobTitle}${record.company ? ` at ${record.company}` : ""}`
                    : "Analyze a job to review keyword coverage."}
              </CardDescription>
            </div>
            {record && !showAnalysis && <strong className="generator-score">{record.atsScore}%</strong>}
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {analysis && showAnalysis ? (
            <>
              <details className="generator-jd-details">
                <summary>Job analysis details</summary>
                <div>
                  {analysis.jdAnalysis.summary && <p>{analysis.jdAnalysis.summary}</p>}
                  {analysis.jdAnalysis.responsibilities.length > 0 && (
                    <section>
                      <strong>Responsibilities (interview discussion)</strong>
                      <ul>
                        {analysis.jdAnalysis.responsibilities.map((item, index) => <li key={`${index}-${item}`}>{item}</li>)}
                      </ul>
                    </section>
                  )}
                  <div className="generator-jd-skill-groups">
                    <div>
                      <strong>Required</strong>
                      <span>{analysis.jdAnalysis.requiredSkills.join(", ") || "None identified"}</span>
                    </div>
                    <div>
                      <strong>Preferred</strong>
                      <span>{analysis.jdAnalysis.preferredSkills.join(", ") || "None identified"}</span>
                    </div>
                  </div>
                </div>
              </details>
              {analysis.gapAnalysis && <RequirementGapReview gap={analysis.gapAnalysis} />}
              {(() => {
                const percentage = atsAlignmentCoveragePercent(
                  analysis.jdAnalysis,
                  [...analysis.covered, ...analysis.weak, ...(analysis.autoIncluded ?? []), ...confirmed]
                );
                return (
                  <>
                    <div className="generator-score-line">
                      <Progress value={percentage} />
                      <strong>{percentage}%</strong>
                    </div>
                    {isKeywordFallback(analysis.jdAnalysis) && (
                      <p className="text-xs text-muted-foreground" role="status">
                        AI analysis was unavailable. This limited keyword-only score may miss requirements; verify it against the full job description.
                      </p>
                    )}
                  </>
                );
              })()}
              {(() => {
                const review = splitJdKeywordsByEvidence(
                  [...analysis.weak, ...analysis.missing],
                  analysis.autoIncluded ?? [],
                  Object.entries(analysis.evidenceByKeyword ?? {})
                    .filter(([, evidence]) => evidence.length > 0)
                    .map(([keyword]) => keyword)
                );
                const weakKeys = new Set(analysis.weak.map(canonicalJdKeywordKey));
                const missing = review.missing;
                return (
                  <KeywordClaimer
                    key={analysis.track}
                    track={analysis.track}
                    missing={missing}
                    weak={review.missing.filter((keyword) => weakKeys.has(canonicalJdKeywordKey(keyword)))}
                    evidenceReview={review.evidenceReview}
                    missingTitle="Missing (no Knowledge Base evidence)"
                    evidenceReviewTitle="Supported / weakly represented in Knowledge Base"
                    evidenceByKeyword={analysis.evidenceByKeyword}
                    claimed={confirmed}
                    onClaimed={onConfirmedBeforeGenerating}
                    onPendingChange={setPendingKeywordConfirmation}
                    emptyText="No missing keywords need review."
                  />
                );
              })()}
              {hasCompleteCandidateKeywordAssessment(analysis.jdAnalysis) && (
                <div className="space-y-3 rounded-md border border-border p-3">
                  <div>
                    <SectionLabel>AI assessment against your saved Knowledge Base</SectionLabel>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Have and partially-have keywords count as ATS-supported. When Key Skills is enabled, they are added automatically without a manual evidence-review or placement step.
                    </p>
                  </div>
                  {(["have", "partial"] as const).map((status) => {
                    const matches = analysis.jdAnalysis.candidateKeywordAssessments?.filter(
                      (assessment) => assessment.status === status
                    ) ?? [];
                    if (matches.length === 0) return null;
                    return (
                      <div key={status}>
                        <SectionLabel>{status === "have" ? "Have" : "Partially have"}</SectionLabel>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {matches.map((assessment) => (
                            <Badge
                              key={canonicalJdKeywordKey(assessment.keyword)}
                              variant="outline"
                              title={`${assessment.reason}${assessment.evidence[0] ? ` Evidence: ${assessment.evidence[0].sourceLabel} - ${assessment.evidence[0].quote}` : ""}`}
                            >
                              {assessment.keyword}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                  {(() => {
                    const unverified = (analysis.jdAnalysis.candidateKeywordAssessments ?? []).filter(
                      (assessment) => assessment.status === "unverified"
                    );
                    if (unverified.length === 0) return null;
                    return (
                      <div role="status">
                        <SectionLabel>Not verified (not marked missing)</SectionLabel>
                        <p className="mt-1 text-xs text-muted-foreground">
                          These keywords could not be checked within the analysis budget. Add evidence or retry before treating them as missing.
                        </p>
                        <div className="mt-2 flex flex-wrap gap-1.5">
                          {unverified.map((assessment) => (
                            <Badge
                              key={canonicalJdKeywordKey(assessment.keyword)}
                              variant="outline"
                              title={assessment.reason}
                            >
                              {assessment.keyword}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    );
                  })()}
                  <details>
                    <summary className="cursor-pointer text-xs text-muted-foreground">
                      How these matches were classified
                    </summary>
                    <ul className="mt-2 flex flex-col gap-2">
                      {analysis.jdAnalysis.candidateKeywordAssessments
                        ?.filter((assessment) => assessment.status !== "dont-have")
                        .map((assessment) => (
                          <li key={canonicalJdKeywordKey(assessment.keyword)} className="text-xs">
                            <strong>{assessment.keyword}:</strong> {assessment.reason}
                            {assessment.evidence.map((item, index) => (
                              <p key={`${item.sourceId}-${index}`} className="mt-0.5 text-muted-foreground">
                                {item.sourceLabel}: {item.quote}
                              </p>
                            ))}
                          </li>
                        ))}
                    </ul>
                  </details>
                </div>
              )}
              {(analysis.autoIncluded ?? []).length > 0 && (
                <div>
                  <SectionLabel>Will be included in Key Skills</SectionLabel>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {analysis.autoIncluded?.map((keyword) => (
                      <Badge key={canonicalJdKeywordKey(keyword)} variant="outline">{keyword}</Badge>
                    ))}
                  </div>
                </div>
              )}
              {analysis.covered.length > 0 && !hasCompleteCandidateKeywordAssessment(analysis.jdAnalysis) && (
                <div>
                  <SectionLabel>Supported by evidence</SectionLabel>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {analysis.covered.map((keyword) => <Badge key={keyword} variant="outline">{keyword}</Badge>)}
                  </div>
                </div>
              )}
              {pendingKeywordConfirmation && (
                <p className="text-xs text-destructive">Confirm selected keywords and placements before generating.</p>
              )}
              <Button onClick={onGenerate} disabled={generating || pendingKeywordConfirmation}>
                {generating
                  ? "Generating..."
                  : pendingKeywordConfirmation
                    ? "Confirm selected keywords"
                    : wantCoverLetter
                      ? "Generate resume and cover letter"
                      : "Generate resume"}
              </Button>
            </>
          ) : record && resume ? (
            <>
              <div className="generator-score-line">
                <Progress value={record.atsScore} />
                <strong>{record.atsScore}%</strong>
              </div>
              {isKeywordFallback(record.jdAnalysis) && (
                <p className="text-xs text-muted-foreground" role="status">
                  AI analysis was unavailable. This limited keyword-only score may miss requirements; verify it against the full job description.
                </p>
              )}
              {(() => {
                const all = uniqueJdKeywords([...record.jdAnalysis.requiredSkills, ...record.jdAnalysis.atsKeywords]);
                const missing = new Set(record.missingKeywords.map(canonicalJdKeywordKey));
                const matched = all.filter((keyword) => !missing.has(canonicalJdKeywordKey(keyword)));
                return (
                  <div className="generator-keyword-summary">
                    <div>
                      <SectionLabel>Matched ({matched.length})</SectionLabel>
                      <div className="mt-2 flex flex-wrap gap-1.5">
                        {matched.length ? matched.map((keyword) => <Badge key={keyword} variant="outline">{keyword}</Badge>) : <span className="text-xs text-muted-foreground">No matched keywords.</span>}
                      </div>
                    </div>
                    <div>
                      <SectionLabel>Missing ({record.missingKeywords.length})</SectionLabel>
                      <div className="mt-2">
                        <KeywordClaimer
                          key={record.track ?? "core-ai"}
                          track={record.track ?? "core-ai"}
                          missing={displayKeywords(
                            record.missingKeywords.filter((keyword) =>
                              !(record.confirmedKeywords ?? []).some(
                                (confirmedKeyword) =>
                                  canonicalJdKeywordKey(confirmedKeyword) === canonicalJdKeywordKey(keyword)
                              )
                            ),
                            record.jdAnalysis
                          )}
                          claimed={[...(record.confirmedKeywords ?? []), ...claimedOnResume]}
                          onClaimed={onConfirmedOnResume}
                          emptyText="No missing keywords detected."
                        />
                      </div>
                    </div>
                  </div>
                );
              })()}
              {(record.confirmedKeywords ?? []).some((keyword) =>
                record.missingKeywords.some((missing) => missing.toLowerCase() === keyword.toLowerCase())
              ) && <p className="text-xs text-muted-foreground">A confirmed keyword was not detected in the final resume. Review its placement.</p>}
              {(resume.evidenceReferences?.length ?? 0) > 0 && (
                <details className="rounded-md border border-border px-3 py-2">
                  <summary className="cursor-pointer text-sm">
                    Approved Knowledge Base sources ({resume.evidenceReferences?.length})
                  </summary>
                  <ul className="mt-2 flex flex-col gap-2">
                    {resume.evidenceReferences?.map((reference) => (
                      <li key={`${reference.id}-${reference.keyword}`} className="text-xs">
                        <strong>{reference.keyword}</strong>
                        <span className="text-muted-foreground">
                          {" "}from {reference.sourceLabel} ({reference.sourceType.replace("-", " ")})
                        </span>
                        <p className="mt-0.5 whitespace-pre-wrap">{reference.text}</p>
                        {(reference.relatedProjectLabels?.length ?? 0) > 0 && (
                          <p className="mt-0.5 text-muted-foreground">
                            Linked projects: {reference.relatedProjectLabels?.join(", ")}
                          </p>
                        )}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
              {record.missingKeywords.length > 0 && (
                <Button variant="outline" size="sm" onClick={onApplySuggestions} disabled={applyingSuggestions || saving}>
                  {applyingSuggestions ? "Checking..." : "Check Knowledge Base evidence"}
                </Button>
              )}
              {evidenceCandidates.length > 0 && (
                <div className="flex flex-col gap-3 rounded-lg border border-border p-3">
                  <div>
                    <p className="text-sm font-medium">Review supported Knowledge Base information</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      Select factual records to copy into this resume. Skills-list entries are not proof of experience.
                    </p>
                  </div>
                  <div className="flex flex-col gap-2">
                    {evidenceCandidates.map((item) => {
                      const key = `${item.keyword}::${item.id}`;
                      return (
                        <label key={key} className="flex cursor-pointer items-start gap-2 rounded-md border border-border/70 p-2.5">
                          <Checkbox
                            checked={selectedEvidenceKeys.includes(key)}
                            aria-label={`Approve ${item.keyword} from ${item.sourceLabel}`}
                            onCheckedChange={(checked) =>
                              setSelectedEvidenceKeys((previous) =>
                                checked === true
                                  ? [...new Set([...previous, key])]
                                  : previous.filter((selected) => selected !== key)
                              )
                            }
                          />
                          <span className="min-w-0 text-xs">
                            <strong>{item.keyword}</strong>
                            <span className="text-muted-foreground">
                              {" "}from {item.sourceLabel} ({item.sourceType.replace("-", " ")}
                              {item.strength === "related" ? ", skills-list evidence" : ""})
                            </span>
                            <span className="mt-1 block whitespace-pre-wrap">{item.text}</span>
                            {(item.relatedProjectLabels?.length ?? 0) > 0 && (
                              <span className="mt-1 block text-muted-foreground">
                                Linked projects: {item.relatedProjectLabels?.join(", ")}
                              </span>
                            )}
                            {(item.relatedExperienceLabels?.length ?? 0) > 0 && (
                              <span className="mt-1 block text-muted-foreground">
                                Linked experience: {item.relatedExperienceLabels?.join(", ")}
                              </span>
                            )}
                          </span>
                        </label>
                      );
                    })}
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={onApproveEvidence}
                    disabled={applyingSuggestions || saving || selectedEvidenceKeys.length === 0}
                  >
                    Add selected evidence to resume ({selectedEvidenceKeys.length})
                  </Button>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-muted-foreground">Your keyword coverage will appear here after analysis.</p>
          )}
        </CardContent>
      </Card>
  );

  const editPanel = record && resume ? (
    activeTab === "resume" ? (
      <ResumeEditor
        resume={resume}
        knowledgeBase={editorKnowledgeBase?.track === editorTrack ? editorKnowledgeBase.value : null}
        onChange={updateResume}
        changedFields={changedFields}
      />
    ) : record.hasCoverLetter ? (
      <Card className="generator-edit-card">
        <CardHeader>
          <CardTitle className="text-base">Edit cover letter</CardTitle>
          <CardDescription>Update the letter and save changes to refresh its PDF and DOCX.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          {coverParagraphs.map((paragraph, index) => (
            <Textarea
              key={index}
              aria-label={`Cover letter paragraph ${index + 1}`}
              value={paragraph}
              rows={5}
              onChange={(event) => {
                const next = [...coverParagraphs];
                next[index] = event.target.value;
                setCoverParagraphs(next);
                setDirty(true);
              }}
            />
          ))}
        </CardContent>
      </Card>
    ) : (
      <p className="text-sm text-muted-foreground">Generate a cover letter to edit its content here.</p>
    )
  ) : (
    <p className="text-sm text-muted-foreground">Generate a resume to edit its content here.</p>
  );
  const reviewPanel = analysis && showAnalysis
    ? <p className="text-sm text-muted-foreground">The ATS review is displayed in the document preview.</p>
    : atsPanel;

  if (!sessionRestored) {
    return <CommonLoader />;
  }

  return (
    <div className="workspace-shell">
      <WorkspaceNavigation activePage="generator" />
      <div className="workspace-main">
        <main className="workspace-page-body generator-page-body">
          <div className={`generator-grid${workspaceSidebarCollapsed ? " is-sidebar-collapsed" : ""}`}>
            <aside
              id="resume-builder"
              className={`generator-build-panel${workspaceSidebarCollapsed ? " is-collapsed" : ""}`}
              aria-label="Resume workspace"
            >
              <div className="generator-panel-heading">
                <div className="generator-panel-title">
                  <SlidersHorizontal aria-hidden="true" />
                  <div>
                    <h2>Resume workspace</h2>
                    <p>Choose a section to continue.</p>
                  </div>
                </div>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  className="generator-sidebar-collapse"
                  aria-label={workspaceSidebarCollapsed ? "Expand resume workspace" : "Collapse resume workspace"}
                  aria-expanded={!workspaceSidebarCollapsed}
                  title={workspaceSidebarCollapsed ? "Expand resume workspace" : "Collapse resume workspace"}
                  onClick={() => setWorkspaceSidebarCollapsed((collapsed) => !collapsed)}
                >
                  {workspaceSidebarCollapsed
                    ? <PanelRightOpen aria-hidden="true" />
                    : <PanelRightClose aria-hidden="true" />}
                </Button>
                <Button
                  type="button"
                  variant="outline"
                  size="icon"
                  aria-label="Create new resume"
                  title="Create new resume"
                  disabled={generating || analyzing || saving || applyingSuggestions}
                  onClick={startNewResume}
                >
                  <Plus aria-hidden="true" />
                </Button>
              </div>

              <div className="generator-sidebar-sections">
                <details ref={buildAccordionRef} className="generator-sidebar-accordion">
                  <summary>
                    <span>Build your resume</span>
                    <ChevronDown aria-hidden="true" />
                  </summary>
                  <div className="generator-sidebar-accordion-content">
                    <div className="generator-form-fields">
                      <div className="flex flex-col gap-2">
                        <SectionLabel>Job Description</SectionLabel>
                        <Textarea
                          ref={jdTextareaRef}
                          placeholder="Paste the full job description here..."
                          value={jdText}
                          onChange={(event) => {
                            setJdText(event.target.value);
                            resetAnalysis();
                          }}
                          rows={5}
                          className="max-h-56"
                        />
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            ref={fileInputRef}
                            type="file"
                            accept=".pdf,.docx,.txt"
                            className="hidden"
                            onChange={(event) => {
                              setJdFile(event.target.files?.[0] ?? null);
                              resetAnalysis();
                            }}
                          />
                          <Button type="button" variant="outline" size="sm" onClick={() => fileInputRef.current?.click()}>
                            Upload file
                          </Button>
                          {jdFile && (
                            <span className="truncate text-xs text-muted-foreground">
                              {jdFile.name}{" "}
                              <button
                                type="button"
                                className="underline"
                                onClick={() => {
                                  setJdFile(null);
                                  resetAnalysis();
                                }}
                              >
                                remove
                              </button>
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-col gap-2">
                        <SectionLabel>Knowledge Base</SectionLabel>
                        <Select
                          value={track}
                          onValueChange={(value) => {
                            if (value) selectResumeTrack(value);
                          }}
                          disabled={generating || analyzing || tracks.length === 0}
                        >
                          <SelectTrigger className="w-full">
                            <SelectValue placeholder="Choose a Knowledge Base">
                              {(value: string) => tracks.find((item) => item.id === value)?.label ?? value}
                            </SelectValue>
                          </SelectTrigger>
                          <SelectContent>
                            {tracks.map((item) => (
                              <SelectItem key={item.id} value={item.id}>
                                {item.label}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>

                      <div className="flex flex-col gap-2">
                        <SectionLabel>Resume Format</SectionLabel>
                        <div className="grid grid-cols-2 gap-2">
                          <Button
                            type="button"
                            size="sm"
                            variant={format === "domestic" ? "default" : "outline"}
                            onClick={() => setFormat("domestic")}
                          >
                            Domestic
                          </Button>
                          <Button
                            type="button"
                            size="sm"
                            variant={format === "gulf" ? "default" : "outline"}
                            onClick={() => setFormat("gulf")}
                          >
                            Abroad / Gulf
                          </Button>
                        </div>
                      </div>

                      <div className="flex flex-col gap-2">
                        <Label
                          htmlFor="additional-info"
                          className="text-xs font-medium tracking-wide text-muted-foreground uppercase"
                        >
                          Additional information (optional)
                        </Label>
                        <Textarea
                          id="additional-info"
                          placeholder="An achievement, a project detail, current availability, etc."
                          value={additionalInfo}
                          onChange={(event) => setAdditionalInfo(event.target.value)}
                          rows={2}
                          className="max-h-32"
                        />
                      </div>

                      <label className="flex cursor-pointer items-center gap-2 text-sm">
                        <Checkbox
                          checked={wantCoverLetter}
                          onCheckedChange={(checked) => setWantCoverLetter(checked === true)}
                        />
                        Also generate a cover letter
                      </label>

                      <Button size="lg" onClick={onAnalyze} disabled={generating || analyzing}>
                        {analyzing ? "Analyzing..." : analysis ? "Analyze another job" : "Analyze job"}
                      </Button>
                    </div>
                  </div>
                </details>
                <details className="generator-sidebar-accordion">
                  <summary>
                    <span>Resume review</span>
                    <ChevronDown aria-hidden="true" />
                  </summary>
                  <div className="generator-sidebar-accordion-content">{reviewPanel}</div>
                </details>
                <details className="generator-sidebar-accordion">
                  <summary>
                    <span>Edit content</span>
                    <ChevronDown aria-hidden="true" />
                  </summary>
                  <div className="generator-sidebar-accordion-content">{editPanel}</div>
                </details>
              </div>
            </aside>

            <section className="generator-preview-column" aria-label="Resume document preview">
              {generating ? (
                <div className="generator-preview-loading" role="status" aria-live="polite">
                  <span className="common-loader-spinner" aria-hidden="true" />
                  <span>Generating your resume…</span>
                </div>
              ) : analyzing ? (
                <div className="generator-empty-preview generator-analysis-loading" role="status">
                  <span><LoaderCircle className="animate-spin" aria-hidden="true" /></span>
                  <h2>Analyzing job description…</h2>
                  <p>Reviewing the role requirements against your selected Knowledge Base.</p>
                </div>
              ) : analysis && showAnalysis ? (
                <div className="generator-preview-analysis">
                  <div className="generator-analysis-heading">
                    <h2>ATS review</h2>
                    <p>Review keyword coverage and confirm any missing skills before generating.</p>
                  </div>
                  <div className="generator-analysis-summary">{atsPanel}</div>
                </div>
              ) : record && resume ? (
                <Tabs
                  value={activeTab}
                  onValueChange={(value) => setActiveTab(value as "resume" | "cover-letter")}
                  className="generator-document-tabs"
                >
                  <div className="generator-document-toolbar">
                    <div className="min-w-0">
                      <h2>{record.jobTitle}{record.company ? ` · ${record.company}` : ""}</h2>
                      <p>{resumeTypeLabel(record.track)} · {record.format === "gulf" ? "Abroad / Gulf" : "Domestic"} · {record.domain}</p>
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                      {record.hasCoverLetter && (
                        <TabsList>
                          <TabsTrigger value="resume">Resume</TabsTrigger>
                          <TabsTrigger value="cover-letter">Cover letter</TabsTrigger>
                        </TabsList>
                      )}
                      <label className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Checkbox
                          checked={syncKnowledgeBase}
                          onCheckedChange={(checked) => setSyncKnowledgeBase(checked === true)}
                          disabled={saving}
                          aria-label="Also synchronize mapped edits to the Knowledge Base"
                        />
                        Sync mapped Knowledge Base edits
                      </label>
                      <Button onClick={onSaveEdits} disabled={!dirty || saving}>
                        {saving ? "Saving..." : "Save changes"}
                      </Button>
                    </div>
                  </div>
                  <TabsContent value="resume" className="generator-document-panel">
                    <div className="generator-pdf-frame">
                      <iframe
                        key={`${record.id}-${previewVersion}`}
                        src={`/api/download/${record.id}/resume.pdf?inline=1&v=${previewVersion}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
                        title="Generated resume preview"
                        loading="eager"
                      />
                    </div>
                    <div className="generator-download-toolbar">
                      <span>Resume document</span>
                      <div className="flex gap-2">
                        <a href={`/api/download/${record.id}/resume.pdf`} download><Button variant="outline" size="sm">Download PDF</Button></a>
                        <a href={`/api/download/${record.id}/resume.docx`} download><Button variant="outline" size="sm">Download DOCX</Button></a>
                      </div>
                    </div>
                  </TabsContent>
                  {record.hasCoverLetter && (
                    <TabsContent value="cover-letter" className="generator-document-panel">
                      <div className="generator-pdf-frame">
                        <iframe
                          key={`cover-letter-${record.id}-${previewVersion}`}
                          src={`/api/download/${record.id}/cover-letter.pdf?inline=1&v=${previewVersion}#toolbar=0&navpanes=0&scrollbar=0&view=FitH`}
                          title="Generated cover letter preview"
                          loading="eager"
                        />
                      </div>
                      <div className="generator-download-toolbar">
                        <span>Cover letter</span>
                        <div className="flex gap-2">
                          <a href={`/api/download/${record.id}/cover-letter.pdf`} download><Button variant="outline" size="sm">Download PDF</Button></a>
                          <a href={`/api/download/${record.id}/cover-letter.docx`} download><Button variant="outline" size="sm">Download DOCX</Button></a>
                        </div>
                      </div>
                    </TabsContent>
                  )}
                </Tabs>
              ) : (
                <div className="generator-empty-preview">
                  <span><FileText aria-hidden="true" /></span>
                  <h2>Your document preview</h2>
                  <p>Open “Build your resume” to add a job description, review its ATS alignment, and create a tailored document.</p>
                </div>
              )}
            </section>

          </div>
        </main>
      </div>
    </div>
  );
}

function ResumeEditor({
  resume,
  knowledgeBase,
  onChange,
  changedFields,
}: {
  resume: ResolvedResume;
  knowledgeBase: KnowledgeBase | null;
  onChange: (updater: (r: ResolvedResume) => void) => void;
  changedFields: Set<string>;
}) {
  const mark = (key: string) => (changedFields.has(key) ? "border-primary ring-2 ring-primary/30" : undefined);
  const [addValue, setAddValue] = useState("");

  function selectedTitle(entry: KnowledgeBase["experience"][number]): string {
    return (
      entry.titleVariants[resume.domain] ||
      entry.titleVariants.default ||
      Object.values(entry.titleVariants).find(Boolean) ||
      "Experience"
    );
  }

  function dateLabel(value: string): string {
    const [year, month] = value.split("-");
    const monthName = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][
      Number(month) - 1
    ];
    return monthName ? `${monthName} ${year}` : year;
  }

  function experienceDateRange(entry: KnowledgeBase["experience"][number]): string {
    const start = entry.startDate ? dateLabel(entry.startDate) : "";
    const end = entry.endDate ? dateLabel(entry.endDate) : entry.endDateLabel || "Present";
    return [start, end].filter(Boolean).join(" - ");
  }

  function resumeHasExperienceBullet(
    source: KnowledgeBase["experience"][number],
    bulletText: string
  ): boolean {
    const title = selectedTitle(source).toLowerCase();
    return resume.experience.some(
      (entry) =>
        entry.company.toLowerCase() === source.company.toLowerCase() &&
        entry.title.toLowerCase() === title &&
        entry.bullets.some((bullet) => bullet.trim() === bulletText.trim())
    );
  }

  function resumeHasSkill(category: string, item: string): boolean {
    return resume.skills.some(
      (skill) =>
        skill.category.toLowerCase() === category.toLowerCase() &&
        skill.items.split(",").some((existing) => existing.trim().toLowerCase() === item.trim().toLowerCase())
    );
  }

  const experienceOptions = (knowledgeBase?.experience ?? []).flatMap((entry) =>
    entry.bullets
      .filter((bullet) => !resumeHasExperienceBullet(entry, bullet.text))
      .map((bullet) => ({
        value: `experience|${entry.id}|${bullet.id}`,
        label: `${entry.company} - ${selectedTitle(entry)} - ${bullet.text}`,
      }))
  );
  const projectOptions = (knowledgeBase?.projects ?? [])
    .filter(
      (project) =>
        !resume.projects.some((existing) => existing.name.toLowerCase() === project.name.toLowerCase())
    )
    .map((project) => ({ value: `project|${project.id}`, label: project.name }));
  const skillOptions = (knowledgeBase?.skills ?? []).flatMap((category, categoryIndex) =>
    category.items
      .map((item, itemIndex) => ({ item, itemIndex }))
      .filter(({ item }) => !resumeHasSkill(category.category, item))
      .map(({ item, itemIndex }) => ({
        value: `skill|${categoryIndex}|${itemIndex}`,
        label: `${category.category}: ${item}`,
      }))
  );
  const educationOptions = (knowledgeBase?.education ?? [])
    .filter(
      (education) =>
        !resume.education.some(
          (existing) =>
            existing.degree.toLowerCase() === education.degree.toLowerCase() &&
            existing.institution.toLowerCase() === education.institution.toLowerCase()
        )
    )
    .map((education, index) => ({
      value: `education|${index}`,
      label: `${education.degree} - ${education.institution}`,
    }));
  const certificationOptions = (knowledgeBase?.certifications ?? [])
    .filter(
      (certification) =>
        !resume.certifications.some(
          (existing) =>
            existing.name.toLowerCase() === certification.name.toLowerCase() &&
            existing.issuer.toLowerCase() === certification.issuer.toLowerCase()
        )
    )
    .map((certification, index) => ({
      value: `certification|${index}`,
      label: `${certification.name} - ${certification.issuer}`,
    }));
  const customSectionOptions = (knowledgeBase?.customSections ?? []).flatMap((section) =>
    section.entries
      .filter((entry) => Object.values(entry.values).some(Boolean))
      .filter(
        (entry) =>
          !resume.customSections
            ?.find((existing) => existing.title === section.title)
            ?.entries.some(
              (existing) =>
                JSON.stringify(existing) ===
                JSON.stringify(
                  Object.fromEntries(
                    section.fields.map((field) => [field.id, entry.values[field.id] ?? ""])
                  )
                )
            )
      )
      .map((entry) => ({
        value: `custom|${section.id}|${entry.id}`,
        label: `${section.title} - ${Object.values(entry.values).filter(Boolean).join(" · ")}`,
      }))
  );
  const summaryOptions = Object.entries(knowledgeBase?.profile.summaryVariants ?? {})
    .filter(([, summary]) => summary && summary.trim() !== resume.summary.trim())
    .map(([domain]) => ({ value: `summary|${domain}`, label: `Summary - ${domain}` }));
  const taglineOptions = Object.entries(knowledgeBase?.profile.taglines ?? {})
    .filter(([, tagline]) => tagline && tagline.trim() !== resume.tagline.trim())
    .map(([domain]) => ({ value: `tagline|${domain}`, label: `Headline - ${domain}` }));
  const availableOptionCount =
    experienceOptions.length +
    projectOptions.length +
    skillOptions.length +
    educationOptions.length +
    certificationOptions.length +
    customSectionOptions.length +
    summaryOptions.length +
    taglineOptions.length;

  function addFromKnowledgeBase(value: string) {
    if (!knowledgeBase || !value) return;
    const [kind, id, childId] = value.split("|");
    if (kind === "experience") {
      const source = knowledgeBase.experience.find((entry) => entry.id === id);
      const bullet = source?.bullets.find((entry) => entry.id === childId);
      if (source && bullet) {
        onChange((current) => {
          const title = selectedTitle(source);
          const sameCompany = current.experience.filter(
            (entry) => entry.company.toLowerCase() === source.company.toLowerCase()
          );
          const target =
            sameCompany.find((entry) => entry.title.toLowerCase() === title.toLowerCase()) ??
            (sameCompany.length === 1 ? sameCompany[0] : undefined);
          if (target) {
            if (!target.bullets.some((text) => text.trim() === bullet.text.trim())) target.bullets.push(bullet.text);
            return;
          }
          current.experience.push({
            title,
            company: source.company,
            location: source.location,
            dateRange: experienceDateRange(source),
            contextLine: source.contextLine,
            bullets: [bullet.text],
          });
        });
      }
    } else if (kind === "project") {
      const source = knowledgeBase.projects.find((entry) => entry.id === id);
      if (source) {
        onChange((current) => {
          if (current.projects.some((project) => project.name.toLowerCase() === source.name.toLowerCase())) return;
          current.projects.push({
            name: source.name,
            subtitle: source.subtitle,
            stack: source.stack.join(", "),
            text: source.text,
          });
        });
      }
    } else if (kind === "skill") {
      const categoryIndex = Number(id);
      const itemIndex = Number(childId);
      const category = knowledgeBase.skills[categoryIndex];
      const item = category?.items[itemIndex];
      if (category && item) {
        onChange((current) => {
          const target = current.skills.find(
            (skill) => skill.category.toLowerCase() === category.category.toLowerCase()
          );
          if (!target) current.skills.push({ category: category.category, items: item });
          else if (
            !target.items.split(",").some((existing) => existing.trim().toLowerCase() === item.toLowerCase())
          ) {
            target.items = target.items.trim() ? `${target.items.trim()}, ${item}` : item;
          }
        });
      }
    } else if (kind === "education") {
      const source = knowledgeBase.education[Number(id)];
      if (source) {
        onChange((current) => {
          if (
            current.education.some(
              (education) =>
                education.degree.toLowerCase() === source.degree.toLowerCase() &&
                education.institution.toLowerCase() === source.institution.toLowerCase()
            )
          ) return;
          current.education.push({
            degree: source.degree,
            field: source.field,
            detail: source.detail,
            institution: source.institution,
            location: source.location,
            dateRange: [source.startYear, source.endYear].filter((year) => year > 0).join(" - "),
          });
        });
      }
    } else if (kind === "certification") {
      const source = knowledgeBase.certifications[Number(id)];
      if (source) {
        onChange((current) => {
          if (
            current.certifications.some(
              (certification) =>
                certification.name.toLowerCase() === source.name.toLowerCase() &&
                certification.issuer.toLowerCase() === source.issuer.toLowerCase()
            )
          ) return;
          current.certifications.push({ ...source });
        });
      }
    } else if (kind === "custom") {
      const sourceSection = knowledgeBase.customSections?.find((section) => section.id === id);
      const sourceEntry = sourceSection?.entries.find((entry) => entry.id === childId);
      if (sourceSection && sourceEntry) {
        onChange((current) => {
          current.customSections ??= [];
          let target = current.customSections.find((section) => section.title === sourceSection.title);
          if (!target) {
            target = {
              title: sourceSection.title,
              fields: sourceSection.fields.map(({ id: fieldId, label }) => ({ id: fieldId, label })),
              entries: [],
            };
            current.customSections.push(target);
          }
          const values = Object.fromEntries(
            target.fields.map((field) => {
              const sourceField = sourceSection.fields.find(
                (candidate) => candidate.id === field.id || candidate.label === field.label
              );
              return [field.id, sourceField ? sourceEntry.values[sourceField.id] ?? "" : ""];
            })
          );
          if (!target.entries.some((entry) => JSON.stringify(entry) === JSON.stringify(values))) {
            target.entries.push(values);
          }
        });
      }
    } else if (kind === "summary") {
      const source = knowledgeBase.profile.summaryVariants[id];
      if (source) onChange((current) => (current.summary = source));
    } else if (kind === "tagline") {
      const source = knowledgeBase.profile.taglines[id];
      if (source) onChange((current) => (current.tagline = source));
    }
    setAddValue("");
  }

  function removeExperienceBullet(experienceIndex: number, bulletIndex: number) {
    onChange((current) => {
      const experience = current.experience[experienceIndex];
      experience.bullets.splice(bulletIndex, 1);
      experience.sourceBulletIds?.splice(bulletIndex, 1);
      if (current.experience[experienceIndex].bullets.length === 0) {
        current.experience.splice(experienceIndex, 1);
      }
    });
  }

  function removeSkillItem(skillIndex: number, itemIndex: number) {
    onChange((current) => {
      const skill = current.skills[skillIndex];
      const items = skill.items.split(",").map((item) => item.trim()).filter(Boolean);
      items.splice(itemIndex, 1);
      if (items.length === 0) current.skills.splice(skillIndex, 1);
      else skill.items = items.join(", ");
    });
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-sm font-semibold">Edit Content</CardTitle>
        <CardDescription>Tweak wording before downloading. Facts stay the same.</CardDescription>
        {knowledgeBase ? (
          availableOptionCount > 0 ? (
            <Select value={addValue} onValueChange={(value) => addFromKnowledgeBase(String(value))}>
              <SelectTrigger className="w-full" aria-label="Add from Knowledge Base">
                <SelectValue placeholder="Add from Knowledge Base" />
              </SelectTrigger>
              <SelectContent
                alignItemWithTrigger={false}
                className="max-h-[min(20rem,var(--available-height))] w-[min(24rem,calc(100vw-2rem))]"
              >
                {experienceOptions.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Experience bullets</SelectLabel>
                    {experienceOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {projectOptions.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Projects</SelectLabel>
                    {projectOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {skillOptions.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Skills</SelectLabel>
                    {skillOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {educationOptions.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Education</SelectLabel>
                    {educationOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {certificationOptions.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Certifications</SelectLabel>
                    {certificationOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {customSectionOptions.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Custom sections</SelectLabel>
                    {customSectionOptions.map((option) => (
                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                    ))}
                  </SelectGroup>
                )}
                {summaryOptions.length + taglineOptions.length > 0 && (
                  <SelectGroup>
                    <SelectLabel>Profile</SelectLabel>
                    {[...summaryOptions, ...taglineOptions].map((option) => (
                      <SelectItem key={option.value} value={option.value}>{option.label}</SelectItem>
                    ))}
                  </SelectGroup>
                )}
              </SelectContent>
            </Select>
          ) : (
            <p className="text-xs text-muted-foreground">All available Knowledge Base content is already in this resume.</p>
          )
        ) : (
          <p className="text-xs text-muted-foreground">Loading Knowledge Base content…</p>
        )}
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <details className="resume-editor-group" open>
          <summary>
            <span>Summary</span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <div className="resume-editor-fields">
            <Label className="text-xs">Professional summary</Label>
            <Textarea
              value={resume.summary}
              rows={4}
              className={mark("summary")}
              onChange={(event) => onChange((current) => (current.summary = event.target.value))}
            />
          </div>
        </details>

        <details className="resume-editor-group">
          <summary>
            <span>Experience <small>{resume.experience.length}</small></span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <div className="resume-editor-fields">
            {resume.experience.map((experience, experienceIndex) => (
              <div key={experienceIndex} className="resume-editor-record">
                <Label className="text-xs">{experience.title} · {experience.company}</Label>
                {experience.bullets.map((bullet, bulletIndex) => (
                  <div key={bulletIndex} className="flex items-start gap-2">
                    <Textarea
                      value={bullet}
                      rows={2}
                      className={mark(`exp-${experienceIndex}-${bulletIndex}`)}
                      aria-label={`${experience.company} bullet ${bulletIndex + 1}`}
                      onChange={(event) =>
                        onChange((current) => {
                          current.experience[experienceIndex].bullets[bulletIndex] = event.target.value;
                        })
                      }
                    />
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                      aria-label={`Remove ${experience.company} bullet ${bulletIndex + 1}`}
                      title="Remove point"
                      onClick={() => removeExperienceBullet(experienceIndex, bulletIndex)}
                    >
                      <Trash2 aria-hidden="true" className="size-4" />
                    </Button>
                  </div>
                ))}
              </div>
            ))}
          </div>
        </details>

        <details className="resume-editor-group">
          <summary>
            <span>Projects <small>{resume.projects.length}</small></span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <div className="resume-editor-fields">
            {resume.projects.map((project, projectIndex) => (
              <div key={projectIndex} className="resume-editor-record">
                <div className="flex items-center justify-between gap-2">
                  <Label className="text-xs">{project.name}</Label>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                    aria-label={`Remove project ${project.name}`}
                    title="Remove project"
                    onClick={() => onChange((current) => { current.projects.splice(projectIndex, 1); })}
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </div>
                <Textarea
                  value={project.text}
                  rows={3}
                  className={mark(`proj-${projectIndex}`)}
                  aria-label={`${project.name} description`}
                  onChange={(event) =>
                    onChange((current) => {
                      current.projects[projectIndex].text = event.target.value;
                    })
                  }
                />
              </div>
            ))}
          </div>
        </details>

        <details className="resume-editor-group">
          <summary>
            <span>Skills <small>{resume.skills.length}</small></span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <div className="resume-editor-fields">
            {resume.skills.map((skill, skillIndex) => (
              <div key={skillIndex} className="resume-editor-record">
                <Label className="text-xs">{skill.category}</Label>
                <Textarea
                  value={skill.items}
                  rows={2}
                  className={mark(`skill-${skillIndex}`)}
                  onChange={(event) =>
                    onChange((current) => {
                      current.skills[skillIndex].items = event.target.value;
                    })
                  }
                />
                <div className="flex flex-wrap gap-1.5">
                  {skill.items
                    .split(",")
                    .map((item, itemIndex) => ({ item: item.trim(), itemIndex }))
                    .filter(({ item }) => Boolean(item))
                    .map(({ item, itemIndex }) => (
                    <span
                      key={`${item}-${itemIndex}`}
                      className="inline-flex items-center gap-1 rounded-full border border-border px-2 py-1 text-xs"
                    >
                      {item}
                      <button
                        type="button"
                        aria-label={`Remove skill ${item}`}
                        title={`Remove ${item}`}
                        className="text-muted-foreground hover:text-destructive"
                        onClick={() => removeSkillItem(skillIndex, itemIndex)}
                      >
                        <Trash2 aria-hidden="true" className="size-3" />
                      </button>
                    </span>
                    ))}
                </div>
              </div>
            ))}
          </div>
        </details>

        <details className="resume-editor-group">
          <summary>
            <span>Education <small>{resume.education.length}</small></span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <div className="resume-editor-fields">
            {resume.education.map((education, index) => (
              <div key={`${education.degree}-${index}`} className="flex items-start justify-between gap-2 border-t border-border/20 pt-2">
                <div className="min-w-0">
                  <Label className="text-xs">{education.degree}</Label>
                  <p className="text-xs text-muted-foreground">
                    {[education.institution, education.dateRange].filter(Boolean).join(" · ")}
                  </p>
                </div>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                  aria-label={`Remove education ${education.degree}`}
                  title="Remove education"
                  onClick={() => onChange((current) => { current.education.splice(index, 1); })}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              </div>
            ))}
          </div>
        </details>

        <details className="resume-editor-group">
          <summary>
            <span>Certifications <small>{resume.certifications.length}</small></span>
            <ChevronDown aria-hidden="true" />
          </summary>
          <div className="resume-editor-fields">
            {resume.certifications.map((certification, index) => (
              <div key={`${certification.name}-${index}`} className="flex items-start justify-between gap-2 border-t border-border/20 pt-2">
                <div className="min-w-0">
                  <Label className="text-xs">{certification.name}</Label>
                  <p className="text-xs text-muted-foreground">{certification.issuer}</p>
                </div>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                  aria-label={`Remove certification ${certification.name}`}
                  title="Remove certification"
                  onClick={() => onChange((current) => { current.certifications.splice(index, 1); })}
                >
                  <Trash2 aria-hidden="true" className="size-4" />
                </Button>
              </div>
            ))}
          </div>
        </details>

        {(resume.customSections ?? []).map((section, sectionIndex) => (
          <details key={`${section.title}-${sectionIndex}`} className="resume-editor-group">
            <summary>
              <span>{section.title} <small>{section.entries.length}</small></span>
              <ChevronDown aria-hidden="true" />
            </summary>
            <div className="resume-editor-fields">
              {section.entries.map((entry, entryIndex) => (
                <div key={entryIndex} className="flex items-start justify-between gap-2 border-t border-border/20 pt-2">
                  <p className="min-w-0 text-xs">
                    {section.fields.map((field) => entry[field.id] ? `${field.label}: ${entry[field.id]}` : "").filter(Boolean).join(" · ")}
                  </p>
                  <Button
                    type="button"
                    size="icon"
                    variant="ghost"
                    className="size-8 shrink-0 text-muted-foreground hover:text-destructive"
                    aria-label={`Remove ${section.title} entry ${entryIndex + 1}`}
                    title="Remove entry"
                    onClick={() =>
                      onChange((current) => {
                        const currentSection = current.customSections?.[sectionIndex];
                        if (!currentSection) return;
                        currentSection.entries.splice(entryIndex, 1);
                        if (currentSection.entries.length === 0) current.customSections?.splice(sectionIndex, 1);
                      })
                    }
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                  </Button>
                </div>
              ))}
            </div>
          </details>
        ))}
      </CardContent>
    </Card>
  );
}
