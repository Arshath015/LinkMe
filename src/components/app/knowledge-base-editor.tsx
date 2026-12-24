"use client";

import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import Image from "next/image";
import {
  ArrowRight,
  Award,
  Briefcase,
  Camera,
  Check,
  ChevronRight,
  Code2,
  Copy,
  Filter,
  GraduationCap,
  History,
  Layers3,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { readApi, errorText, readJsonSafely } from "@/lib/clientError";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Textarea } from "@/components/ui/textarea";
import { Label } from "@/components/ui/label";
import { Badge } from "@/components/ui/badge";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
  DialogClose,
} from "@/components/ui/dialog";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
  DropdownMenuItem,
} from "@/components/ui/dropdown-menu";
import { ALL_KNOWLEDGE_BASES, isResumeTrack } from "@/lib/knowledge-base/types";
import type { PersonalInformation } from "@/lib/knowledge-base/personal";
import {
  filterKnowledgeBaseProjects,
  type ProjectCategoryFilter,
} from "@/lib/knowledge-base/project-links";
import { CommonLoader } from "@/components/common-loader";
import { WorkspaceHeader, WorkspaceNavigation } from "@/components/app/workspace-navigation";
import { cn } from "@/lib/utils";
import type {
  KnowledgeBase,
  KnowledgeBaseTrack,
  ExperienceEntry,
  ProjectEntry,
  SkillCategory,
  EducationEntry,
  Certification,
  CustomKnowledgeBaseSection,
  EntryCategory,
  ResumeTrack,
} from "@/lib/knowledge-base/types";

const CATEGORY_OPTIONS: { value: EntryCategory; label: string }[] = [
  { value: "job", label: "Job / Employment" },
  { value: "freelance", label: "Freelance" },
  { value: "college-project", label: "College Project" },
  { value: "personal-project", label: "Personal Project" },
];
const BUILT_IN_TABS = new Set(["all-content", "personal-info", "experience", "projects", "skills", "education", "certifications"]);
const KB_TAB_SESSION_KEY = "resume-builder-knowledge-base-tab-v1";

function categoryLabel(c?: EntryCategory) {
  return CATEGORY_OPTIONS.find((o) => o.value === c)?.label ?? "Uncategorized";
}

function slugify(text: string, existing: Set<string>): string {
  const base = text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "") || "entry";
  let id = base;
  let n = 2;
  while (existing.has(id)) id = `${base}-${n++}`;
  return id;
}

const MONTH_NAMES = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
function monthLabel(ym: string | null): string {
  if (ym === null) return "Present";
  if (!ym) return "";
  const [y, m] = ym.split("-");
  if (!m) return y;
  const idx = parseInt(m, 10) - 1;
  return `${MONTH_NAMES[idx] ?? m} ${y}`;
}

function storedTab(track: ResumeTrack, kb: KnowledgeBase, dataScope: string): string {
  try {
    const key = dataScope === "legacy"
      ? `${KB_TAB_SESSION_KEY}:${track}`
      : `${KB_TAB_SESSION_KEY}:${dataScope}:${track}`;
    const saved = window.sessionStorage.getItem(key);
    if (saved && BUILT_IN_TABS.has(saved)) return saved;
    if (saved?.startsWith("custom-") && kb.customSections?.some((section) => `custom-${section.id}` === saved)) {
      return saved;
    }
  } catch (error) {
    toast.error(errorText(error, "Could not restore the last Knowledge Base section."));
  }
  return "all-content";
}

const SECTION_NAV = [
  { id: "all-content", label: "All Content" },
  { id: "experience", label: "Experience" },
  { id: "projects", label: "Projects" },
  { id: "skills", label: "Skills" },
  { id: "education", label: "Education" },
  { id: "certifications", label: "Certifications" },
] as const;

type KnowledgeBaseContentRow = {
  key: string;
  title: string;
  type: string;
  description: string;
  tab: string;
  itemId?: string;
  itemIndex?: number;
  sectionId?: string;
};

type KnowledgeBaseVersionSummary = { id: string; versionNumber: number; savedAt: string };
type KnowledgeBaseVersionDetail = KnowledgeBaseVersionSummary & {
  track: ResumeTrack;
  knowledgeBase: KnowledgeBase;
};

export function KnowledgeBaseEditor({
  initialTab,
}: {
  initialTab?: "all-content" | "personal-info";
}) {
  const [kb, setKb] = useState<KnowledgeBase | null>(null);
  const [personalInfo, setPersonalInfo] = useState<PersonalInformation | null>(null);
  const [personalDirty, setPersonalDirty] = useState(false);
  const [personalSaving, setPersonalSaving] = useState(false);
  const [photoVersion, setPhotoVersion] = useState(0);
  const [photoPreviewUrl, setPhotoPreviewUrl] = useState("");
  const [photoUploading, setPhotoUploading] = useState(false);
  const [track, setTrack] = useState<ResumeTrack>("core-ai");
  const [tracks, setTracks] = useState<KnowledgeBaseTrack[]>([
    { id: "core-ai", label: "Core AI" },
    { id: "creative-ai", label: "Creative AI" },
  ]);
  const [dataScope, setDataScope] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [dirty, setDirty] = useState(false);
  const [historyOpen, setHistoryOpen] = useState(false);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyRestoring, setHistoryRestoring] = useState(false);
  const [versions, setVersions] = useState<KnowledgeBaseVersionSummary[]>([]);
  const [selectedVersion, setSelectedVersion] = useState<KnowledgeBaseVersionDetail | null>(null);
  const [activeTab, setActiveTab] = useState("all-content");
  const [globalSearch, setGlobalSearch] = useState("");
  const [contentSearch, setContentSearch] = useState("");
  const [contentFilter, setContentFilter] = useState<"all" | "visible" | "hidden">("all");
  const [projectCategoryFilter, setProjectCategoryFilter] = useState<ProjectCategoryFilter>("all");
  const [projectExperienceFilter, setProjectExperienceFilter] = useState("all");
  const [addContentOpen, setAddContentOpen] = useState(false);
  const [addContentType, setAddContentType] = useState("experience");
  const [pendingAdd, setPendingAdd] = useState<{ tab: string; token: number } | null>(null);
  const [pendingEdit, setPendingEdit] = useState<{ tab: string; id: string; token: number } | null>(null);
  const addRequestToken = useRef(0);
  const editRequestToken = useRef(0);
  const [newSectionOpen, setNewSectionOpen] = useState(false);
  const [newSectionTitle, setNewSectionTitle] = useState("");
  const [newSectionDescription, setNewSectionDescription] = useState("");
  const [creatingSection, setCreatingSection] = useState(false);
  const [newTrackOpen, setNewTrackOpen] = useState(false);
  const [newTrackName, setNewTrackName] = useState("");
  const [newTrackSource, setNewTrackSource] = useState("__empty__");
  const [creatingTrack, setCreatingTrack] = useState(false);
  const [showGuide, setShowGuide] = useState(false);
  const initialTabHandled = useRef(false);

  useEffect(() => {
    let cancelled = false;
    Promise.all([
      fetch("/api/account"),
      fetch(`/api/knowledge-base?track=${track}`),
      fetch("/api/knowledge-base/tracks"),
      fetch("/api/knowledge-base/personal"),
    ])
      .then(async ([accountResponse, knowledgeBaseResponse, tracksResponse, personalResponse]) => {
        const [accountData, knowledgeBase, availableTracks, personal] = await Promise.all([
          readApi<{ dataScope: string; error?: string }>(accountResponse),
          readApi<KnowledgeBase & { error?: string }>(knowledgeBaseResponse),
          readApi<KnowledgeBaseTrack[]>(tracksResponse),
          readApi<PersonalInformation & { error?: string }>(personalResponse),
        ]);
        if (!accountResponse.ok) throw new Error(accountData.error || "Could not load your account.");
        if (!knowledgeBaseResponse.ok) {
          throw new Error(knowledgeBase.error || "Could not load the knowledge base.");
        }
        if (!tracksResponse.ok || !Array.isArray(availableTracks)) {
          throw new Error("Could not load the available Knowledge Base types.");
        }
        if (!personalResponse.ok) {
          throw new Error(personal.error || "Could not load personal information.");
        }
        if (!cancelled) {
          const useInitialTab = Boolean(initialTab) && !initialTabHandled.current;
          if (useInitialTab) initialTabHandled.current = true;
          setTracks(availableTracks);
          setDataScope(accountData.dataScope);
          setKb(knowledgeBase);
          setPersonalInfo(personal);
          setPersonalDirty(false);
          setActiveTab(useInitialTab && initialTab
            ? initialTab
            : storedTab(track, knowledgeBase, accountData.dataScope));
          setLoading(false);
          setDirty(false);
          try {
            const guideKey = `linkme-kb-guide-v1:${accountData.dataScope}`;
            const guideWasSeen = window.localStorage.getItem(guideKey) === "seen";
            if (useInitialTab) window.localStorage.setItem(guideKey, "seen");
            setShowGuide(!useInitialTab && !guideWasSeen);
          } catch {
            setShowGuide(!useInitialTab);
          }
        }
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoading(false);
        toast.error(error instanceof Error ? error.message : "Could not load the knowledge base.");
      });
    return () => {
      cancelled = true;
    };
  }, [initialTab, track]);

  useEffect(() => {
    return () => {
      if (photoPreviewUrl.startsWith("blob:")) URL.revokeObjectURL(photoPreviewUrl);
    };
  }, [photoPreviewUrl]);

  useEffect(() => {
    if (loading || !kb || !dataScope) return;
    try {
      const key = dataScope === "legacy"
        ? `${KB_TAB_SESSION_KEY}:${track}`
        : `${KB_TAB_SESSION_KEY}:${dataScope}:${track}`;
      window.sessionStorage.setItem(key, activeTab);
    } catch (error) {
      toast.error(errorText(error, "Could not remember the active Knowledge Base section."));
    }
  }, [activeTab, track, loading, kb, dataScope]);

  function changeTrack(value: string) {
    if (!isResumeTrack(value) || !tracks.some((item) => item.id === value) || value === track) return;
    if (dirty || personalDirty) {
      toast.error("Save your changes before switching Knowledge Base types.");
      return;
    }
    setLoading(true);
    setActiveTab((current) => current === "personal-info" ? current : "all-content");
    setProjectCategoryFilter("all");
    setProjectExperienceFilter("all");
    setTrack(value);
  }

  async function createKnowledgeBase() {
    const name = newTrackName.trim();
    if (!name) {
      toast.error("Enter a name for the new Knowledge Base.");
      return;
    }

    setCreatingTrack(true);
    try {
      const response = await fetch("/api/knowledge-base/tracks", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          name,
          ...(newTrackSource !== "__empty__" ? { sourceTrackId: newTrackSource } : {}),
        }),
      });
      const data = await readApi<{ track: KnowledgeBaseTrack }>(response);
      setTracks((previous) => [...previous, data.track]);
      setNewTrackOpen(false);
      setNewTrackName("");
      setNewTrackSource("__empty__");
      setLoading(true);
      setActiveTab("all-content");
      setTrack(data.track.id);
      toast.success(`${data.track.label} Knowledge Base created.`);
    } catch (error) {
      toast.error(errorText(error, "Could not create the Knowledge Base."));
    } finally {
      setCreatingTrack(false);
    }
  }

  async function renameKnowledgeBase(item: KnowledgeBaseTrack) {
      const name = window.prompt("Rename this Knowledge Base", item.label)?.trim();
      if (!name || name === item.label) return;
      try {
        const response = await fetch("/api/knowledge-base/tracks", {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ id: item.id, name }),
        });
        const data = await readApi<{ track: KnowledgeBaseTrack }>(response);
        setTracks((previous) => previous.map((trackItem) => trackItem.id === item.id ? data.track : trackItem));
        toast.success(`Knowledge Base renamed to ${data.track.label}.`);
      } catch (error) {
        toast.error(errorText(error, "Could not rename the Knowledge Base."));
    }
  }

  // Safety net for the fields that still rely on the manual "Save changes"
  // button (Skills/Education/Certifications inline edits) - Experience and
  // Project entries persist immediately on their own dialog Save already.
  useEffect(() => {
    if (!dirty && !personalDirty) return;
    function onBeforeUnload(e: BeforeUnloadEvent) {
      e.preventDefault();
    }
    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [dirty, personalDirty]);

  async function persist(nextKb: KnowledgeBase, { silent = false }: { silent?: boolean } = {}): Promise<boolean> {
    setSaving(true);
    try {
      const res = await fetch(`/api/knowledge-base?track=${track}`, {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(nextKb),
      });
      await readApi<{ ok: boolean }>(res);
      setDirty(false);
      if (!silent) toast.success("Knowledge base saved. Future generations will use this.");
      return true;
    } catch (error) {
      toast.error(errorText(error, "Could not save the knowledge base."));
      return false;
    } finally {
      setSaving(false);
    }
  }

  // Computes the next KB synchronously (not via the setKb functional form)
  // so persistImmediately can send the exact right object straight away,
  // rather than depending on a later render to read back fresh state.
  function mutate(updater: (kb: KnowledgeBase) => void, persistImmediately = false) {
    if (!kb) return;
    const next = structuredClone(kb);
    updater(next);
    setKb(next);
    setDirty(true);
    if (persistImmediately) void persist(next, { silent: true });
  }

  async function onSave() {
    if (!kb) return;
    await persist(kb);
  }

  async function openVersionHistory() {
    setHistoryLoading(true);
    setHistoryOpen(true);
    setSelectedVersion(null);
    try {
      const response = await fetch(`/api/knowledge-base/versions?track=${encodeURIComponent(track)}`);
      const data = await readApi<KnowledgeBaseVersionSummary[]>(response);
      if (!response.ok || !Array.isArray(data)) {
        throw new Error("Could not load Knowledge Base history.");
      }
      setVersions(data);
    } catch (error) {
      toast.error(errorText(error, "Could not load Knowledge Base history."));
    } finally {
      setHistoryLoading(false);
    }
  }

  async function inspectVersion(version: KnowledgeBaseVersionSummary) {
    try {
      const response = await fetch(
        `/api/knowledge-base/versions/${encodeURIComponent(version.id)}?track=${encodeURIComponent(track)}`
      );
      const data = await readApi<KnowledgeBaseVersionDetail>(response);
      if (!response.ok || !data.knowledgeBase) throw new Error("Could not load this Knowledge Base version.");
      setSelectedVersion(data);
    } catch (error) {
      toast.error(errorText(error, "Could not inspect this Knowledge Base version."));
    }
  }

  async function restoreVersion(version: KnowledgeBaseVersionSummary) {
    if (dirty || personalDirty) {
      toast.error("Save your current changes before restoring a Knowledge Base version.");
      return;
    }
    setHistoryRestoring(true);
    try {
      const response = await fetch(
        `/api/knowledge-base/versions/${encodeURIComponent(version.id)}?track=${encodeURIComponent(track)}`,
        { method: "POST" }
      );
      const restored = await readApi<KnowledgeBase>(response);
      if (!response.ok) throw new Error("Could not restore this Knowledge Base version.");
      setKb(restored);
      setDirty(false);
      setSelectedVersion(null);
      toast.success("Knowledge Base restored. The previous current version remains in history.");
      try {
        const versionsResponse = await fetch(`/api/knowledge-base/versions?track=${encodeURIComponent(track)}`);
        const latestVersions = await readApi<KnowledgeBaseVersionSummary[]>(versionsResponse);
        if (!versionsResponse.ok || !Array.isArray(latestVersions)) {
          throw new Error("Could not refresh Knowledge Base version history.");
        }
        setVersions(latestVersions);
      } catch (error) {
        toast.error(errorText(error, "Restored successfully, but could not refresh version history."));
      }
    } catch (error) {
      toast.error(errorText(error, "Could not restore this Knowledge Base version."));
    } finally {
      setHistoryRestoring(false);
    }
  }

  function updatePersonalInfo(updater: (info: PersonalInformation) => void) {
    setPersonalInfo((current) => {
      if (!current) return current;
      const next = structuredClone(current);
      updater(next);
      return next;
    });
    setPersonalDirty(true);
  }

  async function savePersonalInfo() {
    if (!personalInfo) return;
    setPersonalSaving(true);
    try {
      const response = await fetch("/api/knowledge-base/personal", {
        method: "PUT",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(personalInfo),
      });
      const saved = await readApi<PersonalInformation>(response);
      setPersonalInfo(saved);
      setPersonalDirty(false);
      toast.success("Personal information saved for every Knowledge Base.");
    } catch (error) {
      toast.error(errorText(error, "Could not save personal information."));
    } finally {
      setPersonalSaving(false);
    }
  }

  async function uploadProfilePhoto(file: File) {
    if (file.type !== "image/jpeg" && file.type !== "image/png") {
      toast.error("Choose a JPG or PNG profile photo.");
      return;
    }
    if (file.size > 3 * 1024 * 1024) {
      toast.error("Profile photos must be 3 MB or smaller.");
      return;
    }
    setPhotoUploading(true);
    try {
      const form = new FormData();
      form.set("photo", file);
      const response = await fetch("/api/knowledge-base/photo", { method: "POST", body: form });
      const saved = await readApi<{ ok: boolean; mimeType: "image/jpeg" | "image/png" }>(response);
      setPersonalInfo((current) => current ? { ...current, photoMimeType: saved.mimeType } : current);
      const version = Date.now();
      setPhotoPreviewUrl(`/api/knowledge-base/photo?v=${version}`);
      setPhotoVersion(version);
      toast.success("Profile photo saved.");
    } catch (error) {
      toast.error(errorText(error, "Could not save the profile photo."));
    } finally {
      setPhotoUploading(false);
    }
  }

  async function createCustomSection() {
    if (!kb) return;
    const title = newSectionTitle.trim();
    const description = newSectionDescription.trim();
    if (!title) {
      toast.error("Enter a title for the new section.");
      return;
    }
    if ((kb.customSections ?? []).some((section) => section.title.trim().toLowerCase() === title.toLowerCase())) {
      toast.error("A section with this title already exists.");
      return;
    }
    if (BUILT_IN_TABS.has(title.toLowerCase())) {
      toast.error("Choose a title that does not duplicate a built-in Knowledge Base section.");
      return;
    }

    setCreatingSection(true);
    try {
      const response = await fetch("/api/knowledge-base/sections", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ track, title, description }),
      });
      const data = await readApi<{ section: CustomKnowledgeBaseSection }>(response);
      if (!data.section || !Array.isArray(data.section.fields) || data.section.fields.length < 2) {
        throw new Error("The generated section layout was incomplete. Please try again.");
      }

      const next = structuredClone(kb);
      next.customSections = [...(next.customSections ?? []), data.section];
      const saved = await persist(next, { silent: true });
      setKb(next);
      setDirty(!saved);
      setActiveTab(`custom-${data.section.id}`);
      setNewSectionOpen(false);
      setNewSectionTitle("");
      setNewSectionDescription("");
      if (saved) {
        const extractedCount = Object.values(data.section.entries[0]?.values ?? {}).filter(Boolean).length;
        toast.success(
          extractedCount
            ? `“${data.section.title}” section saved with ${extractedCount} detail(s) extracted from your brief.`
            : `“${data.section.title}” section created and saved.`
        );
      }
    } catch (error) {
      toast.error(errorText(error, "Could not create the custom section."));
    } finally {
      setCreatingSection(false);
    }
  }

  function deleteCustomSection(sectionId: string) {
    const section = kb?.customSections?.find((item) => item.id === sectionId);
    if (!kb || !section || !window.confirm(`Delete "${section.title}" and all of its entries?`)) return;
    setActiveTab("all-content");
    mutate((nextKb) => {
      nextKb.customSections = (nextKb.customSections ?? []).filter((item) => item.id !== sectionId);
    }, true);
  }

  function toggleSection(sectionId: string) {
    mutate((nextKb) => {
      nextKb.sectionVisibility = {
        ...(nextKb.sectionVisibility ?? {}),
        [sectionId]: !(nextKb.sectionVisibility?.[sectionId] ?? true),
      };
    });
  }

  function requestAddContent(tab: string) {
    if (tab === "all-content" || tab === "personal-info") {
      setAddContentOpen(true);
      return;
    }
    setActiveTab(tab);
    if (tab === "skills") {
      mutate((nextKb) => nextKb.skills.push({ category: "New Category", domains: [], items: [] }));
    } else if (tab === "education") {
      const year = new Date().getFullYear();
      mutate((nextKb) => nextKb.education.push({
        degree: "",
        field: null,
        detail: "",
        institution: "",
        location: "",
        startYear: year,
        endYear: year,
      }));
    } else if (tab === "certifications") {
      mutate((nextKb) => nextKb.certifications.push({ name: "", issuer: "", detail: null }));
    } else {
      setPendingAdd({ tab, token: ++addRequestToken.current });
    }
  }

  function requestEditContent(row: KnowledgeBaseContentRow) {
    setActiveTab(row.tab);
    if (row.itemId) {
      setPendingEdit({ tab: row.tab, id: row.itemId, token: ++editRequestToken.current });
    }
  }

  function duplicateContent(row: KnowledgeBaseContentRow) {
    if (!kb) return;
    if (row.tab === "experience" && row.itemId) {
      const source = kb.experience.find((item) => item.id === row.itemId);
      if (!source) return;
      mutate((nextKb) => {
        const ids = new Set(nextKb.experience.map((item) => item.id));
        nextKb.experience.unshift({ ...structuredClone(source), id: slugify(`${source.id}-copy`, ids) });
      }, true);
    } else if (row.tab === "projects" && row.itemId) {
      const source = kb.projects.find((item) => item.id === row.itemId);
      if (!source) return;
      mutate((nextKb) => {
        const ids = new Set(nextKb.projects.map((item) => item.id));
        nextKb.projects.unshift({ ...structuredClone(source), id: slugify(`${source.id}-copy`, ids) });
      }, true);
    } else if (row.tab === "skills" && row.itemIndex !== undefined) {
      const source = kb.skills[row.itemIndex];
      if (!source) return;
      mutate((nextKb) => {
        nextKb.skills.push({ ...structuredClone(source), category: `${source.category} (copy)` });
      }, true);
    } else if (row.tab === "education" && row.itemIndex !== undefined) {
      const source = kb.education[row.itemIndex];
      if (!source) return;
      mutate((nextKb) => nextKb.education.push(structuredClone(source)), true);
    } else if (row.tab === "certifications" && row.itemIndex !== undefined) {
      const source = kb.certifications[row.itemIndex];
      if (!source) return;
      mutate((nextKb) => nextKb.certifications.push(structuredClone(source)), true);
    } else if (row.tab.startsWith("custom-") && row.itemId && row.sectionId) {
      const section = kb.customSections?.find((item) => item.id === row.sectionId);
      const source = section?.entries.find((item) => item.id === row.itemId);
      if (!source) return;
      mutate((nextKb) => {
        const target = nextKb.customSections?.find((item) => item.id === row.sectionId);
        target?.entries.push({ ...structuredClone(source), id: crypto.randomUUID() });
      }, true);
    } else {
      return;
    }
    toast.success("Content duplicated.");
  }

  function deleteContent(row: KnowledgeBaseContentRow) {
    if (!kb || !window.confirm(`Delete "${row.title}"? This cannot be undone.`)) return;
    if (row.tab === "experience" && row.itemId) {
      mutate((nextKb) => {
        nextKb.experience = nextKb.experience.filter((item) => item.id !== row.itemId);
        nextKb.projects = nextKb.projects.map((project) => ({
          ...project,
          experienceIds: (project.experienceIds ?? []).filter((id) => id !== row.itemId),
          experienceReferences: (project.experienceReferences ?? []).filter(
            (reference) => reference.experienceId !== row.itemId
          ),
        }));
      }, true);
    } else if (row.tab === "projects" && row.itemId) {
      mutate((nextKb) => {
        nextKb.projects = nextKb.projects.filter((item) => item.id !== row.itemId);
      }, true);
    } else if (row.tab === "skills" && row.itemIndex !== undefined) {
      mutate((nextKb) => {
        nextKb.skills = nextKb.skills.filter((_, index) => index !== row.itemIndex);
      }, true);
    } else if (row.tab === "education" && row.itemIndex !== undefined) {
      mutate((nextKb) => {
        nextKb.education = nextKb.education.filter((_, index) => index !== row.itemIndex);
      }, true);
    } else if (row.tab === "certifications" && row.itemIndex !== undefined) {
      mutate((nextKb) => {
        nextKb.certifications = nextKb.certifications.filter((_, index) => index !== row.itemIndex);
      }, true);
    } else if (row.tab.startsWith("custom-") && row.itemId && row.sectionId) {
      mutate((nextKb) => {
        const target = nextKb.customSections?.find((item) => item.id === row.sectionId);
        if (target) target.entries = target.entries.filter((item) => item.id !== row.itemId);
      }, true);
    } else {
      return;
    }
    toast.success("Content deleted.");
  }

  function dismissGuide() {
    setShowGuide(false);
    if (!dataScope) return;
    try {
      window.localStorage.setItem(`linkme-kb-guide-v1:${dataScope}`, "seen");
    } catch (error) {
      toast.error(errorText(error, "Could not save your onboarding preference."));
    }
  }

  if (!kb || !personalInfo) {
    return <CommonLoader />;
  }

  const overviewCards = [
    { id: "experience", label: "Experiences", count: kb.experience.length, icon: Briefcase },
    { id: "projects", label: "Projects", count: kb.projects.length, icon: Layers3 },
    { id: "skills", label: "Skills", count: kb.skills.reduce((count, category) => count + category.items.length, 0), icon: Code2 },
    { id: "education", label: "Education", count: kb.education.length, icon: GraduationCap },
    { id: "certifications", label: "Certifications", count: kb.certifications.length, icon: Award },
  ];

  const contentRows: KnowledgeBaseContentRow[] = [
    ...kb.experience.map((entry) => ({
      key: `experience-${entry.id}`,
      title: entry.titleVariants.default || entry.company || "Untitled experience",
      type: "Experience",
      description: [entry.company, entry.location, ...entry.bullets.map((bullet) => bullet.text)].filter(Boolean).join(" · "),
      tab: "experience",
      itemId: entry.id,
    })),
    ...kb.projects.map((entry) => ({
      key: `project-${entry.id}`,
      title: entry.name || "Untitled project",
      type: "Project",
      description: [entry.subtitle, entry.stack.join(", "), entry.text].filter(Boolean).join(" · "),
      tab: "projects",
      itemId: entry.id,
    })),
    ...kb.skills.map((entry, itemIndex) => ({
      key: `skill-${itemIndex}`,
      title: entry.category || "Untitled skill category",
      type: "Skills",
      description: [...entry.items, ...entry.domains].join(", "),
      tab: "skills",
      itemIndex,
    })),
    ...kb.education.map((entry, itemIndex) => ({
      key: `education-${itemIndex}`,
      title: [entry.degree, entry.field].filter(Boolean).join(" · ") || "Education",
      type: "Education",
      description: [entry.institution, entry.location, entry.detail].filter(Boolean).join(" · "),
      tab: "education",
      itemIndex,
    })),
    ...kb.certifications.map((entry, itemIndex) => ({
      key: `certification-${itemIndex}`,
      title: entry.name || "Certification",
      type: "Certification",
      description: [entry.issuer, entry.detail].filter(Boolean).join(" · "),
      tab: "certifications",
      itemIndex,
    })),
    ...(kb.customSections ?? []).flatMap((section) =>
      section.entries.map((entry) => ({
        key: `custom-${section.id}-${entry.id}`,
        title: section.fields.map((field) => entry.values[field.id]?.trim()).find(Boolean) || section.title,
        type: section.title,
        description: section.fields
          .map((field) => entry.values[field.id]?.trim() ? `${field.label}: ${entry.values[field.id].trim()}` : "")
          .filter(Boolean)
          .join(" · "),
        tab: `custom-${section.id}`,
        itemId: entry.id,
        sectionId: section.id,
      }))
    ),
  ];
  const sectionCounts: Record<string, number> = {
    "all-content": contentRows.length,
    "personal-info": 1,
    experience: kb.experience.length,
    projects: kb.projects.length,
    skills: kb.skills.length,
    education: kb.education.length,
    certifications: kb.certifications.length,
  };
  for (const section of kb.customSections ?? []) {
    sectionCounts[`custom-${section.id}`] = section.entries.length;
  }
  const normalizedSearch = `${globalSearch} ${contentSearch}`.trim().toLowerCase();
  const activeProjectFilters =
    Number(projectCategoryFilter !== "all") + Number(projectExperienceFilter !== "all");
  const filteredContentRows = contentRows.filter((row) => {
    const matchesSearch = !normalizedSearch ||
      `${row.title} ${row.type} ${row.description}`.toLowerCase().includes(normalizedSearch);
    const visibilityId = row.sectionId ?? row.tab;
    const isVisible = kb.sectionVisibility?.[visibilityId] !== false;
    const matchesVisibility = contentFilter === "all" ||
      (contentFilter === "visible" ? isVisible : !isVisible);
    return matchesSearch && matchesVisibility;
  });

  return (
    <div className="workspace-shell knowledge-base-layout">
      {loading && <CommonLoader />}
      <WorkspaceNavigation
        activePage="knowledge-base"
        showDeleteProfile
        avatarVersion={photoVersion}
        hasProfilePhoto={
          personalInfo
            ? Boolean(personalInfo.photoMimeType || personalInfo.gulf.photoAsset)
            : undefined
        }
      />
      <div className="workspace-main">
        <WorkspaceHeader
          title="Knowledge Base"
          subtitle="Keep your career evidence organized, accurate, and ready for tailored resumes."
          searchValue={globalSearch}
          onSearchChange={setGlobalSearch}
          searchPlaceholder="Search Knowledge Base"
          showAccountActions={false}
          actions={
            <div className="kb-global-actions">
              <Select value={track} onValueChange={(value) => value && changeTrack(value)}>
                <SelectTrigger className="kb-track-select" aria-label="Choose Knowledge Base">
                  <SelectValue>{(value: string) => tracks.find((item) => item.id === value)?.label ?? "Knowledge Base"}</SelectValue>
                </SelectTrigger>
                <SelectContent align="start" side="bottom" alignItemWithTrigger={false} className="min-w-52">
                  {tracks.map((item) => <SelectItem key={item.id} value={item.id}>{item.label}</SelectItem>)}
                </SelectContent>
              </Select>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={`Rename ${tracks.find((item) => item.id === track)?.label ?? "Knowledge Base"}`}
                title="Rename Knowledge Base"
                onClick={() => {
                  const selectedTrack = tracks.find((item) => item.id === track);
                  if (selectedTrack) void renameKnowledgeBase(selectedTrack);
                }}
              >
                <Pencil aria-hidden="true" />
              </Button>
              <Button
                type="button"
                variant="outline"
                onClick={() => setNewTrackOpen(true)}
                disabled={saving || creatingSection || creatingTrack || personalDirty || personalSaving || photoUploading}
              >
                <Plus aria-hidden="true" />
                New type
              </Button>
            </div>
          }
        />
        <main className="workspace-page-body kb-page-body">
          <div className="kb-overview-grid" aria-label="Knowledge Base summary">
            {overviewCards.map(({ id, label, count, icon: Icon }) => (
              <button
                key={id}
                type="button"
                className="kb-overview-card"
                onClick={() => setActiveTab(id)}
              >
                <span className="kb-overview-icon"><Icon aria-hidden="true" /></span>
                <span className="kb-overview-copy">
                  <strong>{count}</strong>
                  <span>{label}</span>
                </span>
                <ChevronRight className="kb-overview-chevron" aria-hidden="true" />
              </button>
            ))}
          </div>
          <div className="kb-save-toolbar">
            <p>{dirty ? "Knowledge Base changes are unsaved." : personalDirty ? "Personal information has unsaved changes." : "All changes are saved."}</p>
            <div>
              <Button
                type="button"
                variant="outline"
                onClick={async () => {
                  try {
                    const response = await fetch(`/api/knowledge-base/restore?track=${track}`, { method: "POST" });
                    const restored = await readApi<KnowledgeBase>(response);
                    setKb(restored);
                    setDirty(false);
                    toast.success("Restored the previous saved version.");
                  } catch (error) {
                    toast.error(errorText(error, "Nothing to undo."));
                  }
                }}
              >
                Undo last save
              </Button>
              <Button type="button" variant="outline" onClick={() => void openVersionHistory()}>
                <History aria-hidden="true" />
                Knowledge Base history
              </Button>
              <Button onClick={onSave} disabled={!dirty || saving}>
                {saving ? "Saving..." : dirty ? "Save changes" : "Saved"}
              </Button>
            </div>
          </div>
          {showGuide && (
            <section className="kb-welcome">
              <div className="kb-welcome-heading">
                <div>
                  <p className="kb-eyebrow">Your profile workspace</p>
                  <h2>Welcome to your LinkMe workspace</h2>
                  <p>Keep your career evidence accurate here. LinkMe uses enabled sections to build tailored, trustworthy resumes.</p>
                </div>
                <Button variant="ghost" size="icon-sm" aria-label="Dismiss setup guide" onClick={dismissGuide}><X /></Button>
              </div>
              <div className="kb-welcome-steps">
                {[
                  ["01", "Complete your profile", "Add contact details and your Abroad / Gulf photo once."],
                  ["02", "Review your evidence", "Keep experience, skills, projects, and education accurate."],
                  ["03", "Generate with confidence", "Analyze a job description, then tailor your resume."],
                ].map(([number, title, description]) => (
                  <div key={number}>
                    <span>{number}</span>
                    <strong>{title}</strong>
                    <p>{description}</p>
                  </div>
                ))}
              </div>
              <div className="kb-welcome-actions">
                <Button onClick={() => { setActiveTab("personal-info"); dismissGuide(); }}>
                  Start with personal information <ArrowRight />
                </Button>
                <button type="button" onClick={dismissGuide}>I know my way around</button>
              </div>
            </section>
          )}
          <Tabs value={activeTab} onValueChange={setActiveTab} orientation="vertical" className="kb-content-layout">
            <aside className="kb-sections-panel">
              <div className="kb-sections-heading">
                <div>
                  <p className="kb-eyebrow">Your library</p>
                  <h2>Sections</h2>
                </div>
                <span>{contentRows.length}</span>
              </div>
              <p className="kb-section-group-label">Shared information</p>
              <TabsList className="kb-sections-list">
                <TabsTrigger value="personal-info" className="kb-section-trigger">
                  <span>Personal information</span>
                  <span className="kb-section-count">{sectionCounts["personal-info"]}</span>
                </TabsTrigger>
              </TabsList>
              <p className="kb-section-group-label">Selected Knowledge Base</p>
              <TabsList className="kb-sections-list">
                {SECTION_NAV.map((section) => (
                  <div key={section.id} className="kb-section-nav-row">
                    <TabsTrigger value={section.id} className="kb-section-trigger">
                      <span>{section.label}</span>
                      <span className="kb-section-count">{sectionCounts[section.id] ?? 0}</span>
                    </TabsTrigger>
                    {section.id !== "all-content" && (
                      <button
                        type="button"
                        className="kb-visibility-toggle"
                        aria-label={`${kb.sectionVisibility?.[section.id] === false ? "Enable" : "Disable"} ${section.label}`}
                        title={`${kb.sectionVisibility?.[section.id] === false ? "Enable" : "Disable"} section in resumes`}
                        onClick={() => toggleSection(section.id)}
                      >
                        {kb.sectionVisibility?.[section.id] === false ? <span aria-hidden="true">○</span> : <Check aria-hidden="true" />}
                      </button>
                    )}
                  </div>
                ))}
                {(kb.customSections ?? []).map((section) => {
                  const sectionId = `custom-${section.id}`;
                  return (
                    <div key={section.id} className="kb-section-nav-row">
                      <TabsTrigger value={sectionId} className="kb-section-trigger">
                        <span>{section.title}</span>
                        <span className="kb-section-count">{sectionCounts[sectionId] ?? 0}</span>
                      </TabsTrigger>
                      <button
                        type="button"
                        className="kb-visibility-toggle"
                        aria-label={`${kb.sectionVisibility?.[section.id] === false ? "Enable" : "Disable"} ${section.title}`}
                        title={`${kb.sectionVisibility?.[section.id] === false ? "Enable" : "Disable"} section in resumes`}
                        onClick={() => toggleSection(section.id)}
                      >
                        {kb.sectionVisibility?.[section.id] === false ? <span aria-hidden="true">○</span> : <Check aria-hidden="true" />}
                      </button>
                    </div>
                  );
                })}
              </TabsList>
              <Button
                type="button"
                variant="outline"
                className="kb-add-section"
                disabled={saving || creatingSection}
                onClick={() => setNewSectionOpen(true)}
              >
                <Plus aria-hidden="true" />
                Add custom section
              </Button>
              {kb.suggestedSections && kb.suggestedSections.length > 0 && (
                <div className="kb-suggestions">
                  <strong>ATS section suggestions</strong>
                  <p>Consider adding: {kb.suggestedSections.join(", ")}.</p>
                </div>
              )}
            </aside>
            <section className="kb-content-panel">
              <header className="kb-content-panel-header">
                <div className="kb-content-heading">
                  <p className="kb-eyebrow">{tracks.find((item) => item.id === track)?.label ?? "Knowledge Base"}</p>
                  <h2>
                    {activeTab === "all-content"
                      ? "All Content"
                      : activeTab === "personal-info"
                        ? "Personal Information"
                        : SECTION_NAV.find((section) => section.id === activeTab)?.label
                          ?? kb.customSections?.find((section) => `custom-${section.id}` === activeTab)?.title
                          ?? "Knowledge Base"}
                  </h2>
                  <p>
                    {activeTab === "all-content"
                      ? "Review and manage evidence across this Knowledge Base."
                      : activeTab === "personal-info"
                        ? "Shared contact details and profile information used across your Knowledge Bases."
                        : `Manage ${activeTab.startsWith("custom-") ? "custom section" : activeTab} records and resume visibility.`}
                  </p>
                </div>
                <div className="kb-content-toolbar">
                  <label className="kb-content-search">
                    <Search aria-hidden="true" />
                    <Input
                      type="search"
                      value={contentSearch}
                      onChange={(event) => setContentSearch(event.target.value)}
                      placeholder="Search content"
                      aria-label="Search Knowledge Base content"
                    />
                  </label>
                  {activeTab === "projects" ? (
                    <DropdownMenu>
                      <DropdownMenuTrigger
                        render={
                          <Button
                            type="button"
                            variant="outline"
                            className="kb-filter-button"
                            aria-label="Filter projects"
                            aria-pressed={activeProjectFilters > 0}
                          />
                        }
                      >
                        <Filter aria-hidden="true" />
                        Filter: {activeProjectFilters || "All"}
                      </DropdownMenuTrigger>
                      <DropdownMenuContent align="end" className="min-w-60">
                        <div className="px-1.5 py-1 text-xs font-medium text-muted-foreground">Category</div>
                        <DropdownMenuRadioGroup
                          value={projectCategoryFilter}
                          onValueChange={(value) => setProjectCategoryFilter(value as ProjectCategoryFilter)}
                        >
                          <DropdownMenuRadioItem value="all">All categories</DropdownMenuRadioItem>
                          {CATEGORY_OPTIONS.map((category) => (
                            <DropdownMenuRadioItem key={category.value} value={category.value}>
                              {category.label}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                        <DropdownMenuSeparator />
                        <div className="px-1.5 py-1 text-xs font-medium text-muted-foreground">Experience</div>
                        <DropdownMenuRadioGroup
                          value={projectExperienceFilter}
                          onValueChange={setProjectExperienceFilter}
                        >
                          <DropdownMenuRadioItem value="all">All experiences</DropdownMenuRadioItem>
                          {kb.experience.map((experience) => (
                            <DropdownMenuRadioItem key={experience.id} value={experience.id}>
                              {experience.company}
                            </DropdownMenuRadioItem>
                          ))}
                        </DropdownMenuRadioGroup>
                        {activeProjectFilters > 0 && (
                          <>
                            <DropdownMenuSeparator />
                            <DropdownMenuItem
                              onClick={() => {
                                setProjectCategoryFilter("all");
                                setProjectExperienceFilter("all");
                              }}
                            >
                              Clear filters
                            </DropdownMenuItem>
                          </>
                        )}
                      </DropdownMenuContent>
                    </DropdownMenu>
                  ) : (
                    <Button
                      type="button"
                      variant="outline"
                      className="kb-filter-button"
                      aria-pressed={contentFilter !== "all"}
                      onClick={() => setContentFilter((current) => current === "all" ? "visible" : current === "visible" ? "hidden" : "all")}
                      title="Cycle through all, visible, and hidden sections"
                    >
                      <Filter aria-hidden="true" />
                      Filter: {contentFilter}
                    </Button>
                  )}
                  <Button
                    type="button"
                    onClick={() => requestAddContent(activeTab)}
                    disabled={activeTab === "personal-info" || saving}
                  >
                    <Plus aria-hidden="true" />
                    Add Content
                  </Button>
                </div>
              </header>
              <div className="kb-tab-content">
                <TabsContent value="all-content" className="kb-tab-view">
                  <div className="kb-content-table-wrap">
                    <table className="kb-content-table">
                      <thead>
                        <tr>
                          <th scope="col">Title</th>
                          <th scope="col">Content type</th>
                          <th scope="col">Last updated</th>
                          <th scope="col"><span className="sr-only">Actions</span></th>
                        </tr>
                      </thead>
                      <tbody>
                        {filteredContentRows.map((row) => (
                          <tr key={row.key}>
                            <td>
                              <button type="button" className="kb-row-title" onClick={() => requestEditContent(row)}>
                                {row.title}
                              </button>
                              {row.description && <span className="kb-row-description">{row.description}</span>}
                            </td>
                            <td><span className="kb-type-badge">{row.type}</span></td>
                            <td className="kb-last-updated">Not tracked</td>
                            <td>
                              <div className="kb-row-actions">
                                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Edit ${row.title}`} title="Edit" onClick={() => requestEditContent(row)}>
                                  <Pencil aria-hidden="true" />
                                </Button>
                                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Duplicate ${row.title}`} title="Duplicate" onClick={() => duplicateContent(row)}>
                                  <Copy aria-hidden="true" />
                                </Button>
                                <Button type="button" variant="ghost" size="icon-sm" aria-label={`Delete ${row.title}`} title="Delete" onClick={() => deleteContent(row)}>
                                  <Trash2 aria-hidden="true" />
                                </Button>
                              </div>
                            </td>
                          </tr>
                        ))}
                        {filteredContentRows.length === 0 && (
                          <tr>
                            <td colSpan={4} className="kb-table-empty">
                              {contentRows.length === 0 ? "No content yet. Add a section entry to start building your Knowledge Base." : "No content matches the current search or filter."}
                            </td>
                          </tr>
                        )}
                      </tbody>
                    </table>
                  </div>
                </TabsContent>
                <TabsContent value="personal-info" className="kb-tab-view">
                  <PersonalInformationTab
                    info={personalInfo}
                    tracks={tracks}
                    defaultTrackId={track}
                    onChange={updatePersonalInfo}
                    onSave={savePersonalInfo}
                    saving={personalSaving}
                    dirty={personalDirty}
                    photoUrl={
                      photoPreviewUrl ||
                      (personalInfo.photoMimeType || personalInfo.gulf.photoAsset
                        ? `/api/knowledge-base/photo?v=${photoVersion}`
                        : null)
                    }
                    photoUploading={photoUploading}
                    onPhotoUpload={uploadProfilePhoto}
                  />
                </TabsContent>
                <TabsContent value="experience" className="kb-tab-view">
                  <ExperienceTab
                    key={`experience-${pendingAdd?.tab === "experience" ? pendingAdd.token : 0}-${pendingEdit?.tab === "experience" ? pendingEdit.token : 0}`}
                    kb={kb}
                    mutate={mutate}
                    addRequest={pendingAdd}
                    editRequest={pendingEdit}
                  />
                </TabsContent>
                <TabsContent value="projects" className="kb-tab-view">
                  <ProjectsTab
                    key={`projects-${pendingAdd?.tab === "projects" ? pendingAdd.token : 0}-${pendingEdit?.tab === "projects" ? pendingEdit.token : 0}`}
                    kb={kb}
                    mutate={mutate}
                    addRequest={pendingAdd}
                    editRequest={pendingEdit}
                    categoryFilter={projectCategoryFilter}
                    experienceFilter={projectExperienceFilter}
                    search={normalizedSearch}
                  />
                </TabsContent>
                <TabsContent value="skills" className="kb-tab-view"><SkillsTab kb={kb} mutate={mutate} /></TabsContent>
                <TabsContent value="education" className="kb-tab-view"><EducationTab kb={kb} mutate={mutate} /></TabsContent>
                <TabsContent value="certifications" className="kb-tab-view"><CertificationsTab kb={kb} mutate={mutate} /></TabsContent>
                {(kb.customSections ?? []).map((section) => (
                  <TabsContent
                    key={`${section.id}-${pendingAdd?.tab === `custom-${section.id}` ? pendingAdd.token : 0}-${pendingEdit?.tab === `custom-${section.id}` ? pendingEdit.token : 0}`}
                    value={`custom-${section.id}`}
                    className="kb-tab-view"
                  >
                    <CustomSectionTab
                      section={section}
                      mutate={mutate}
                      onDelete={deleteCustomSection}
                      addRequest={pendingAdd}
                      editRequest={pendingEdit}
                    />
                  </TabsContent>
                ))}
              </div>
            </section>
          </Tabs>
        </main>
      </div>

      <Dialog
        open={historyOpen}
        onOpenChange={(open) => {
          if (!historyRestoring) setHistoryOpen(open);
        }}
      >
        <DialogContent className="sm:max-w-4xl">
          <DialogHeader>
            <DialogTitle>Knowledge Base version history</DialogTitle>
            <DialogDescription>
              This history contains only snapshots of this Knowledge Base type. Saved resume versions are managed separately from My Resumes.
            </DialogDescription>
          </DialogHeader>
          <div className="grid gap-4 md:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)]">
            <section className="flex max-h-[60vh] flex-col gap-2 overflow-y-auto">
              <h3 className="text-sm font-semibold">Saved versions</h3>
              {historyLoading && <p role="status" className="text-sm text-muted-foreground">Loading history…</p>}
              {!historyLoading && versions.length === 0 && (
                <p className="text-sm text-muted-foreground">No saved Knowledge Base versions yet.</p>
              )}
              {versions.map((version) => (
                <div key={version.id} className="flex items-center justify-between gap-2 rounded-md border p-2">
                  <div className="min-w-0">
                    <strong className="text-sm">Version {version.versionNumber}</strong>
                    <p className="text-xs text-muted-foreground">
                      {new Date(version.savedAt).toLocaleString()}
                    </p>
                  </div>
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => void inspectVersion(version)}
                  >
                    Inspect
                  </Button>
                </div>
              ))}
            </section>
            <section className="max-h-[60vh] overflow-y-auto rounded-md border p-3">
              {!selectedVersion ? (
                <p className="text-sm text-muted-foreground">Choose a version to inspect its saved content.</p>
              ) : (
                <>
                  <div className="mb-3 flex items-start justify-between gap-2">
                    <div>
                      <h3 className="font-semibold">Snapshot contents</h3>
                      <p className="text-xs text-muted-foreground">
                        Saved {new Date(selectedVersion.savedAt).toLocaleString()}
                      </p>
                    </div>
                  </div>
                  <p className="mb-3 text-xs text-muted-foreground">
                    {selectedVersion.knowledgeBase.experience.length} experiences ·{" "}
                    {selectedVersion.knowledgeBase.projects.length} projects ·{" "}
                    {selectedVersion.knowledgeBase.skills.length} skill categories ·{" "}
                    {selectedVersion.knowledgeBase.education.length} education records ·{" "}
                    {selectedVersion.knowledgeBase.certifications.length} certifications
                  </p>
                  <div className="flex flex-col gap-2 text-sm">
                    <details>
                      <summary className="cursor-pointer font-medium">Profile</summary>
                      <p className="mt-1 whitespace-pre-wrap text-muted-foreground">
                        {selectedVersion.knowledgeBase.profile.name}
                        {selectedVersion.knowledgeBase.profile.summaryVariants.default
                          ? `\n${selectedVersion.knowledgeBase.profile.summaryVariants.default}`
                          : ""}
                      </p>
                    </details>
                    <details>
                      <summary className="cursor-pointer font-medium">Experience</summary>
                      <ul className="mt-1 list-inside list-disc text-muted-foreground">
                        {selectedVersion.knowledgeBase.experience.map((entry) => (
                          <li key={entry.id}>{entry.company} · {entry.titleVariants.default}</li>
                        ))}
                      </ul>
                    </details>
                    <details>
                      <summary className="cursor-pointer font-medium">Projects</summary>
                      <ul className="mt-1 list-inside list-disc text-muted-foreground">
                        {selectedVersion.knowledgeBase.projects.map((project) => (
                          <li key={project.id}>{project.name}: {project.text}</li>
                        ))}
                      </ul>
                    </details>
                    <details>
                      <summary className="cursor-pointer font-medium">Skills</summary>
                      <ul className="mt-1 list-inside list-disc text-muted-foreground">
                        {selectedVersion.knowledgeBase.skills.map((skill) => (
                          <li key={skill.category}>{skill.category}: {skill.items.join(", ")}</li>
                        ))}
                      </ul>
                    </details>
                  </div>
                  <p className="mt-4 text-xs text-muted-foreground">
                    Restoring creates a new history entry and does not remove newer versions.
                  </p>
                  <Button
                    type="button"
                    className="mt-2"
                    disabled={historyRestoring || dirty || personalDirty}
                    onClick={() => void restoreVersion(selectedVersion)}
                  >
                    {historyRestoring ? "Restoring…" : "Restore this version"}
                  </Button>
                </>
              )}
            </section>
          </div>
        </DialogContent>
      </Dialog>

      <Dialog
        open={newSectionOpen}
        onOpenChange={(open) => {
          if (!creatingSection) setNewSectionOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create a custom section</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="custom-section-title">Section title</Label>
              <Input
                id="custom-section-title"
                maxLength={80}
                placeholder="For example, Publications, Awards, or Volunteering"
                value={newSectionTitle}
                onChange={(event) => setNewSectionTitle(event.target.value)}
                disabled={creatingSection}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label htmlFor="custom-section-description">Brief about this section (optional)</Label>
              <Textarea
                id="custom-section-description"
                maxLength={1200}
                rows={3}
                placeholder="What kind of information should this section hold?"
                value={newSectionDescription}
                onChange={(event) => setNewSectionDescription(event.target.value)}
                disabled={creatingSection}
              />
            </div>
            <p className="text-xs text-muted-foreground">
              AI will design the fields and prefill only facts it can find in your title or brief. Review those values
              and add any missing facts yourself.
            </p>
          </div>
          <DialogFooter>
            <Button variant="outline" onClick={() => setNewSectionOpen(false)} disabled={creatingSection}>
              Cancel
            </Button>
            <Button onClick={createCustomSection} disabled={creatingSection || !newSectionTitle.trim()}>
              {creatingSection ? "Designing section..." : "Generate section"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog open={addContentOpen} onOpenChange={setAddContentOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Add Knowledge Base content</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-2">
            <Label>Content type</Label>
            <Select value={addContentType} onValueChange={(value) => value && setAddContentType(value)}>
              <SelectTrigger className="w-full">
                <SelectValue>
                  {(value: string) => {
                    const builtIn = SECTION_NAV.find((section) => section.id === value);
                    const custom = kb.customSections?.find((section) => `custom-${section.id}` === value);
                    return builtIn?.label ?? custom?.title ?? "Choose a section";
                  }}
                </SelectValue>
              </SelectTrigger>
              <SelectContent>
                {SECTION_NAV.filter((section) => section.id !== "all-content").map((section) => (
                  <SelectItem key={section.id} value={section.id}>{section.label}</SelectItem>
                ))}
                {(kb.customSections ?? []).map((section) => (
                  <SelectItem key={section.id} value={`custom-${section.id}`}>{section.title}</SelectItem>
                ))}
              </SelectContent>
            </Select>
            <p className="text-xs text-muted-foreground">Choose where to add a record. Existing forms and validations are unchanged.</p>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setAddContentOpen(false)}>Cancel</Button>
            <Button
              type="button"
              onClick={() => {
                setAddContentOpen(false);
                requestAddContent(addContentType);
              }}
            >
              Continue
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Dialog
        open={newTrackOpen}
        onOpenChange={(open) => {
          if (!creatingTrack) setNewTrackOpen(open);
        }}
      >
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Create a Knowledge Base type</DialogTitle>
          </DialogHeader>
          <div className="flex flex-col gap-3">
            <div className="flex flex-col gap-1">
              <Label htmlFor="knowledge-base-type-name">Name</Label>
              <Input
                id="knowledge-base-type-name"
                maxLength={50}
                placeholder="For example, Product Design or Data Science"
                value={newTrackName}
                onChange={(event) => setNewTrackName(event.target.value)}
                disabled={creatingTrack}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label>Starting content</Label>
              <Select
                value={newTrackSource}
                onValueChange={(value) => { if (value) setNewTrackSource(value); }}
                disabled={creatingTrack}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>
                    {(value: string) => value === "__empty__"
                      ? "Start with an empty Knowledge Base"
                      : `Copy ${tracks.find((item) => item.id === value)?.label ?? value}`}
                  </SelectValue>
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="__empty__">Start with an empty Knowledge Base</SelectItem>
                  {tracks.map((item) => (
                    <SelectItem key={item.id} value={item.id}>
                      Copy {item.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <p className="text-xs text-muted-foreground">
                You can keep it empty or copy an existing type and edit it independently.
              </p>
            </div>
          </div>
          <DialogFooter>
            <Button
              variant="outline"
              onClick={() => setNewTrackOpen(false)}
              disabled={creatingTrack}
            >
              Cancel
            </Button>
            <Button onClick={createKnowledgeBase} disabled={creatingTrack || !newTrackName.trim()}>
              {creatingTrack ? "Creating..." : "Create Knowledge Base"}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function PersonalInformationTab({
  info,
  tracks,
  defaultTrackId,
  onChange,
  onSave,
  saving,
  dirty,
  photoUrl,
  photoUploading,
  onPhotoUpload,
}: {
  info: PersonalInformation;
  tracks: KnowledgeBaseTrack[];
  defaultTrackId: ResumeTrack;
  onChange: (updater: (info: PersonalInformation) => void) => void;
  onSave: () => void;
  saving: boolean;
  dirty: boolean;
  photoUrl: string | null;
  photoUploading: boolean;
  onPhotoUpload: (file: File) => void;
}) {
  const contactFields: {
    key: Exclude<keyof PersonalInformation["contact"], "portfolio" | "portfolios">;
    label: string;
    placeholder: string;
  }[] = [
    { key: "email", label: "Email", placeholder: "name@example.com" },
    { key: "phone", label: "Phone", placeholder: "+1 555 0100" },
    { key: "linkedin", label: "LinkedIn", placeholder: "https://linkedin.com/in/..." },
    { key: "github", label: "GitHub", placeholder: "https://github.com/..." },
  ];
  const locationFields: { key: keyof PersonalInformation["location"]; label: string }[] = [
    { key: "city", label: "City" },
    { key: "country", label: "Country" },
  ];
  const gulfFields: { key: Exclude<keyof PersonalInformation["gulf"], "languages" | "photoAsset">; label: string }[] = [
    { key: "nationality", label: "Nationality" },
    { key: "passportNo", label: "Passport number" },
    { key: "maritalStatus", label: "Marital status" },
    { key: "currentLocationLabel", label: "Current location (resume label)" },
    { key: "availability", label: "Availability" },
    { key: "willingToRelocate", label: "Willingness to relocate" },
  ];
  const [photoDragging, setPhotoDragging] = useState(false);
  const photoInputRef = useRef<HTMLInputElement>(null);

  return (
    <div className="flex w-full flex-col gap-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Personal information</CardTitle>
          <CardDescription>
            Shared across all Knowledge Base types. These details are used in your resume header and Abroad / Gulf profile.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-5">
          <div className="grid gap-3 sm:grid-cols-2">
            <div className="flex flex-col gap-1 sm:col-span-2">
              <Label htmlFor="personal-name">Full name</Label>
              <Input
                id="personal-name"
                maxLength={120}
                value={info.name}
                onChange={(event) => onChange((next) => { next.name = event.target.value; })}
              />
            </div>
            {contactFields.map((field) => (
              <div key={field.key} className="flex flex-col gap-1">
                <Label htmlFor={`personal-${field.key}`}>{field.label}</Label>
                <Input
                  id={`personal-${field.key}`}
                  maxLength={500}
                  value={info.contact[field.key]}
                  placeholder={field.placeholder}
                  onChange={(event) =>
                    onChange((next) => { next.contact[field.key] = event.target.value; })
                  }
                />
              </div>
            ))}
            {locationFields.map((field) => (
              <div key={field.key} className="flex flex-col gap-1">
                <Label htmlFor={`personal-${field.key}`}>{field.label}</Label>
                <Input
                  id={`personal-${field.key}`}
                  maxLength={500}
                  value={info.location[field.key]}
                  onChange={(event) =>
                    onChange((next) => { next.location[field.key] = event.target.value; })
                  }
                />
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-3 border-t border-border pt-4 sm:flex-row sm:items-start">
            {photoUrl ? (
              <Image
                src={photoUrl}
                alt="Professional profile photo"
                width={112}
                height={140}
                unoptimized
                className="h-36 w-28 rounded-md border border-border object-cover"
              />
            ) : (
              <div className="flex h-36 w-28 items-center justify-center rounded-md border border-dashed border-border text-muted-foreground">
                <Camera className="size-6" />
              </div>
            )}
            <div className="flex flex-col gap-2">
              <Label htmlFor="personal-profile-photo">Professional photo (Abroad / Gulf)</Label>
              <input
                ref={photoInputRef}
                id="personal-profile-photo"
                type="file"
                accept="image/jpeg,image/png,.jpg,.jpeg,.png"
                className="sr-only"
                disabled={photoUploading}
                onChange={(event) => {
                  const file = event.target.files?.[0];
                  if (file) onPhotoUpload(file);
                  event.target.value = "";
                }}
              />
              <div
                className={cn("professional-photo-dropzone", photoDragging && "is-dragging")}
                onDragOver={(event) => {
                  event.preventDefault();
                  setPhotoDragging(true);
                }}
                onDragLeave={() => setPhotoDragging(false)}
                onDrop={(event) => {
                  event.preventDefault();
                  setPhotoDragging(false);
                  const file = event.dataTransfer.files[0];
                  if (file) onPhotoUpload(file);
                }}
              >
                <button
                  type="button"
                  aria-label="Choose or drop a professional photo"
                  disabled={photoUploading}
                  onClick={() => photoInputRef.current?.click()}
                >
                  <Upload aria-hidden="true" />
                  <span>{photoUploading ? "Uploading photo..." : "Drag and drop a photo or browse"}</span>
                </button>
              </div>
              <p className="text-xs text-muted-foreground">JPG or PNG, up to 3 MB. It is included in Abroad / Gulf PDF and DOCX resumes.</p>
              {photoUploading && <span className="text-xs text-muted-foreground">Uploading photo...</span>}
            </div>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Portfolio links</CardTitle>
          <CardDescription>
            Add multiple links and choose which Knowledge Base types can include each one in generated resumes.
          </CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          {info.portfolioLinks.map((link, index) => (
            <div key={link.id} className="rounded-xl border border-border p-4">
              <div className="grid gap-3 sm:grid-cols-[minmax(0,0.8fr)_minmax(0,1.2fr)_auto]">
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`portfolio-label-${link.id}`}>Link name</Label>
                  <Input
                    id={`portfolio-label-${link.id}`}
                    maxLength={80}
                    value={link.label}
                    onChange={(event) => onChange((next) => {
                      next.portfolioLinks[index].label = event.target.value;
                    })}
                    placeholder="Portfolio"
                  />
                </div>
                <div className="flex flex-col gap-1">
                  <Label htmlFor={`portfolio-url-${link.id}`}>URL</Label>
                  <Input
                    id={`portfolio-url-${link.id}`}
                    type="url"
                    maxLength={500}
                    value={link.url}
                    onChange={(event) => onChange((next) => {
                      next.portfolioLinks[index].url = event.target.value;
                    })}
                    placeholder="https://example.com"
                  />
                </div>
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  aria-label={`Remove ${link.label || "portfolio link"}`}
                  className="self-end text-destructive"
                  onClick={() => onChange((next) => {
                    next.portfolioLinks.splice(index, 1);
                  })}
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
              <fieldset className="mt-4">
                <legend className="mb-2 text-sm font-medium">Use this link in</legend>
                <div className="flex flex-wrap gap-x-5 gap-y-2">
                  <label className="flex items-center gap-2 text-sm">
                    <Checkbox
                      checked={link.trackIds.includes(ALL_KNOWLEDGE_BASES)}
                      onCheckedChange={(checked) => onChange((next) => {
                        next.portfolioLinks[index].trackIds = checked ? [ALL_KNOWLEDGE_BASES] : [];
                      })}
                    />
                    All Knowledge Bases
                  </label>
                  {tracks.map((item) => (
                    <label key={item.id} className="flex items-center gap-2 text-sm">
                      <Checkbox
                        checked={link.trackIds.includes(ALL_KNOWLEDGE_BASES) || link.trackIds.includes(item.id)}
                        disabled={link.trackIds.includes(ALL_KNOWLEDGE_BASES)}
                        onCheckedChange={(checked) => onChange((next) => {
                          const trackIds = new Set(next.portfolioLinks[index].trackIds.filter((id) => id !== ALL_KNOWLEDGE_BASES));
                          if (checked) trackIds.add(item.id);
                          else trackIds.delete(item.id);
                          next.portfolioLinks[index].trackIds = [...trackIds];
                        })}
                      />
                      {item.label}
                    </label>
                  ))}
                </div>
              </fieldset>
            </div>
          ))}
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={() => onChange((next) => {
                next.portfolioLinks.push({
                  id: crypto.randomUUID(),
                  label: "Portfolio",
                  url: "",
                  trackIds: [defaultTrackId],
                });
              })}
              disabled={info.portfolioLinks.length >= 30}
            >
              <Plus />
              Add portfolio link
            </Button>
          </div>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Additional Abroad / Gulf details</CardTitle>
          <CardDescription>Optional personal details included when you choose the Abroad / Gulf format.</CardDescription>
        </CardHeader>
        <CardContent className="flex flex-col gap-4">
          <div className="grid gap-3 sm:grid-cols-2">
            {gulfFields.map((field) => (
              <div key={field.key} className="flex flex-col gap-1">
                <Label htmlFor={`personal-${field.key}`}>{field.label}</Label>
                <Input
                  id={`personal-${field.key}`}
                  maxLength={500}
                  value={info.gulf[field.key]}
                  onChange={(event) =>
                    onChange((next) => { next.gulf[field.key] = event.target.value; })
                  }
                />
              </div>
            ))}
          </div>

          <div className="flex flex-col gap-2">
            <div className="flex items-center justify-between gap-2">
              <Label>Languages</Label>
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={() => onChange((next) => { next.gulf.languages.push({ name: "", level: "" }); })}
              >
                <Plus />
                Add language
              </Button>
            </div>
            {info.gulf.languages.map((language, index) => (
              <div key={index} className="grid items-center gap-2 sm:grid-cols-[1fr_1fr_auto]">
                <Input
                  aria-label={`Language ${index + 1}`}
                  maxLength={80}
                  placeholder="Language"
                  value={language.name}
                  onChange={(event) =>
                    onChange((next) => { next.gulf.languages[index].name = event.target.value; })
                  }
                />
                <Input
                  aria-label={`Language level ${index + 1}`}
                  maxLength={80}
                  placeholder="Proficiency"
                  value={language.level}
                  onChange={(event) =>
                    onChange((next) => { next.gulf.languages[index].level = event.target.value; })
                  }
                />
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  aria-label={`Remove language ${index + 1}`}
                  onClick={() =>
                    onChange((next) => { next.gulf.languages.splice(index, 1); })
                  }
                >
                  <Trash2 className="size-4" />
                </Button>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>

      <div className="flex justify-end">
        <Button onClick={onSave} disabled={!dirty || saving}>
          {saving ? "Saving..." : dirty ? "Save personal information" : "Personal information saved"}
        </Button>
      </div>
    </div>
  );
}

type Mutate = (updater: (kb: KnowledgeBase) => void, persistImmediately?: boolean) => void;
type ContentAddRequest = { tab: string; token: number } | null;
type ContentEditRequest = { tab: string; id: string; token: number } | null;

// ---------- Experience ----------

function ExperienceTab({
  kb,
  mutate,
  addRequest,
  editRequest,
}: {
  kb: KnowledgeBase;
  mutate: Mutate;
  addRequest: ContentAddRequest;
  editRequest: ContentEditRequest;
}) {
  const requestedEntry = editRequest?.tab === "experience"
    ? kb.experience.find((entry) => entry.id === editRequest.id)
    : undefined;
  const requestedAdd = addRequest?.tab === "experience";
  const [editing, setEditing] = useState<ExperienceEntry | null>(() =>
    requestedEntry
      ? structuredClone(requestedEntry)
      : requestedAdd
        ? {
            id: "",
            company: "",
            location: "",
            startDate: "",
            endDate: null,
            endDateLabel: "Present",
            titleVariants: { default: "" },
            contextLine: "",
            bullets: [],
            category: "job",
          }
        : null
  );
  const [open, setOpen] = useState(Boolean(requestedEntry || requestedAdd));
  const [dialogKey, setDialogKey] = useState(editRequest?.token ?? addRequest?.token ?? 0);

  function startAdd() {
    setDialogKey((key) => key + 1);
    setEditing({
      id: "",
      company: "",
      location: "",
      startDate: "",
      endDate: null,
      endDateLabel: "Present",
      titleVariants: { default: "" },
      contextLine: "",
      bullets: [],
      category: "job",
    });
    setOpen(true);
  }

  function startEdit(e: ExperienceEntry) {
    setDialogKey((key) => key + 1);
    setEditing(structuredClone(e));
    setOpen(true);
  }

  function save(entry: ExperienceEntry) {
    mutate((kb) => {
      const isNew = !kb.experience.some((e) => e.id === entry.id);
      if (isNew) {
        const ids = new Set(kb.experience.map((e) => e.id));
        entry.id = entry.id || slugify(entry.company, ids);
        kb.experience = [entry, ...kb.experience];
      } else {
        kb.experience = kb.experience.map((e) => (e.id === entry.id ? entry : e));
      }
    }, true);
    setOpen(false);
    toast.success("Saved.");
  }

  function remove(id: string) {
    mutate((kb) => {
      kb.experience = kb.experience.filter((e) => e.id !== id);
      kb.projects = kb.projects.map((project) => ({
        ...project,
        experienceIds: (project.experienceIds ?? []).filter((experienceId) => experienceId !== id),
        experienceReferences: (project.experienceReferences ?? []).filter(
          (reference) => reference.experienceId !== id
        ),
      }));
    }, true);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <Button size="sm" onClick={startAdd}>
          Add experience
        </Button>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        {kb.experience.map((e) => (
          <Card key={e.id}>
            <CardHeader>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-sm">{e.titleVariants.default || "(untitled)"}</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    {e.company} - {e.location}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {monthLabel(e.startDate)} - {monthLabel(e.endDate)}
                  </p>
                </div>
                <Badge variant="secondary">{categoryLabel(e.category)}</Badge>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              <p className="text-xs text-muted-foreground">{e.bullets.length} bullet(s)</p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => startEdit(e)}>
                  Edit
                </Button>
                <Button size="sm" variant="outline" onClick={() => remove(e.id)}>
                  Delete
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>

      {editing && (
        <ExperienceDialog
          key={dialogKey}
          open={open}
          onOpenChange={setOpen}
          entry={editing}
          onSave={save}
        />
      )}
    </div>
  );
}

function ExperienceDialog({
  open,
  onOpenChange,
  entry,
  onSave,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  entry: ExperienceEntry;
  onSave: (e: ExperienceEntry) => void;
}) {
  const [form, setForm] = useState(entry);
  const [bulletDraft, setBulletDraft] = useState("");
  const [extractUrl, setExtractUrl] = useState("");
  const [extracting, setExtracting] = useState(false);

  const isPresent = form.endDate === null;

  function appendBullets(texts: string[]) {
    setForm((f) => ({
      ...f,
      bullets: [
        ...f.bullets,
        ...texts.map((text, i) => ({
          id: `${f.id || "new"}-b${f.bullets.length + i + 1}`,
          tags: [],
          text,
          variants: [],
          metrics: [],
        })),
      ],
    }));
  }

  function addBullet() {
    if (!bulletDraft.trim()) return;
    appendBullets([bulletDraft.trim()]);
    setBulletDraft("");
  }

  function removeBullet(i: number) {
    setForm((f) => ({ ...f, bullets: f.bullets.filter((_, idx) => idx !== i) }));
  }

  function updateBulletText(i: number, text: string) {
    setForm((f) => ({
      ...f,
      bullets: f.bullets.map((b, idx) => (idx === i ? { ...b, text } : b)),
    }));
  }

  async function extractBulletsFromUrl() {
    if (!extractUrl.trim()) return;
    setExtracting(true);
    try {
      const res = await fetch("/api/knowledge-base/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: extractUrl.trim(), kind: "bullets" }),
      });
      const data = await readJsonSafely<{
        error?: string;
        bullets: string[];
      }>(res);
      if (!res.ok) {
        toast.error(data.error || "Could not extract from that URL.");
        return;
      }
      appendBullets(data.bullets);
      toast.success(`Added ${data.bullets.length} bullet(s) - review and edit before saving.`);
      setExtractUrl("");
    } catch (error) {
      toast.error(errorText(error, "Could not extract from that URL."));
    } finally {
      setExtracting(false);
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[1200px]">
        <DialogHeader>
          <DialogTitle>{entry.id ? "Edit experience" : "Add experience"}</DialogTitle>
        </DialogHeader>
        <div className="flex max-h-[60vh] flex-col gap-4 overflow-y-auto scrollbar-hidden pr-1">
          <div className="grid grid-cols-3 gap-2">
            <div className="flex flex-col gap-1">
              <Label>Company / Client</Label>
              <Input value={form.company} onChange={(e) => setForm({ ...form, company: e.target.value })} />
            </div>
            <div className="flex flex-col gap-1">
              <Label>Location</Label>
              <Input value={form.location} onChange={(e) => setForm({ ...form, location: e.target.value })} />
            </div>
            <div className="flex flex-col gap-1">
              <Label>Title</Label>
              <Input
                value={form.titleVariants.default}
                onChange={(e) => setForm({ ...form, titleVariants: { ...form.titleVariants, default: e.target.value } })}
              />
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2">
            <div className="flex flex-col gap-1">
              <Label>Start month</Label>
              <Input type="month" value={form.startDate} onChange={(e) => setForm({ ...form, startDate: e.target.value })} />
            </div>
            <div className="flex flex-col gap-1">
              <Label>End month</Label>
              <Input
                type="month"
                disabled={isPresent}
                value={form.endDate ?? ""}
                onChange={(e) => setForm({ ...form, endDate: e.target.value, endDateLabel: monthLabel(e.target.value) })}
              />
            </div>
            <div className="flex flex-col gap-1">
              <Label>Current role</Label>
              <label className="flex h-9 items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={isPresent}
                  onChange={(e) =>
                    setForm({
                      ...form,
                      endDate: e.target.checked ? null : "",
                      endDateLabel: e.target.checked ? "Present" : "",
                    })
                  }
                />
                Present
              </label>
            </div>
            <div className="flex flex-col gap-1">
              <Label>Category</Label>
              <Select
                value={form.category ?? "job"}
                onValueChange={(v) => setForm({ ...form, category: v as EntryCategory })}
              >
                <SelectTrigger className="w-full">
                  <SelectValue>{(v: string) => categoryLabel(v as EntryCategory)}</SelectValue>
                </SelectTrigger>
                <SelectContent>
                  {CATEGORY_OPTIONS.map((o) => (
                    <SelectItem key={o.value} value={o.value}>
                      {o.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="flex flex-col gap-1">
            <Label>Context line (optional)</Label>
            <Textarea
              rows={2}
              value={form.contextLine ?? ""}
              onChange={(e) => setForm({ ...form, contextLine: e.target.value })}
            />
          </div>

          <div className="flex flex-col gap-1">
            <Label>Bullets</Label>
            <div className="flex gap-2">
              <Input
                placeholder="Paste a GitHub repo (or any) URL to extract bullets from..."
                value={extractUrl}
                onChange={(e) => setExtractUrl(e.target.value)}
              />
              <Button size="sm" variant="outline" onClick={extractBulletsFromUrl} disabled={extracting || !extractUrl.trim()}>
                {extracting ? "Extracting..." : "Extract"}
              </Button>
            </div>
            {form.bullets.map((b, i) => (
              <div key={b.id} className="flex items-start gap-2">
                <Textarea
                  rows={2}
                  className="flex-1 text-xs"
                  value={b.text}
                  onChange={(e) => updateBulletText(i, e.target.value)}
                />
                <Button size="sm" variant="outline" onClick={() => removeBullet(i)}>
                  Remove
                </Button>
              </div>
            ))}
            <div className="flex gap-2">
              <Textarea
                rows={2}
                placeholder="Describe what you did and built..."
                value={bulletDraft}
                onChange={(e) => setBulletDraft(e.target.value)}
              />
              <Button size="sm" variant="outline" onClick={addBullet}>
                Add
              </Button>
            </div>
          </div>
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline">Cancel</Button>} />
          <Button
            onClick={() => {
              if (!form.company.trim() || !form.titleVariants.default.trim()) {
                toast.error("Company and title are required.");
                return;
              }
              onSave(form);
            }}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Projects ----------

function ProjectsTab({
  kb,
  mutate,
  addRequest,
  editRequest,
  categoryFilter,
  experienceFilter,
  search,
}: {
  kb: KnowledgeBase;
  mutate: Mutate;
  addRequest: ContentAddRequest;
  editRequest: ContentEditRequest;
  categoryFilter: ProjectCategoryFilter;
  experienceFilter: string;
  search: string;
}) {
  const requestedProject = editRequest?.tab === "projects"
    ? kb.projects.find((project) => project.id === editRequest.id)
    : undefined;
  const requestedAdd = addRequest?.tab === "projects";
  const [editing, setEditing] = useState<ProjectEntry | null>(() =>
    requestedProject
      ? structuredClone(requestedProject)
      : requestedAdd
        ? {
            id: "",
            name: "",
            subtitle: "",
            stack: [],
            tags: [],
            text: "",
            variants: [],
            experienceIds: [],
            category: "personal-project",
          }
        : null
  );
  const [open, setOpen] = useState(Boolean(requestedProject || requestedAdd));
  const [dialogKey, setDialogKey] = useState(editRequest?.token ?? addRequest?.token ?? 0);
  const [url, setUrl] = useState("");
  const [extracting, setExtracting] = useState(false);
  const filteredProjects = filterKnowledgeBaseProjects(kb.projects, {
    category: categoryFilter,
    experienceId: experienceFilter,
    search,
  });

  function startAdd(prefill?: Partial<ProjectEntry>) {
    setDialogKey((key) => key + 1);
    setEditing({
      id: "",
      name: "",
      subtitle: "",
      stack: [],
      tags: [],
      text: "",
      variants: [],
      experienceIds: [],
      category: "personal-project",
      ...prefill,
    });
    setOpen(true);
  }

  function startEdit(p: ProjectEntry) {
    setDialogKey((key) => key + 1);
    setEditing(structuredClone(p));
    setOpen(true);
  }

  function save(entry: ProjectEntry) {
    mutate((kb) => {
      const previous = kb.projects.find((project) => project.id === entry.id);
      const previousExperienceIds = previous?.experienceIds ?? [];
      const selectedExperienceIds = [...new Set(
        (entry.experienceIds ?? []).filter((id) => kb.experience.some((experience) => experience.id === id))
      )];
      const removedExperienceIds = new Set(
        previousExperienceIds.filter((id) => !selectedExperienceIds.includes(id))
      );
      entry.experienceIds = selectedExperienceIds;
      entry.experienceReferences = (entry.experienceReferences ?? []).filter(
        (reference) => !reference.experienceId || !removedExperienceIds.has(reference.experienceId)
      );
      const isNew = !previous;
      if (isNew) {
        const ids = new Set(kb.projects.map((p) => p.id));
        entry.id = entry.id || slugify(entry.name, ids);
        kb.projects = [entry, ...kb.projects];
      } else {
        kb.projects = kb.projects.map((p) => (p.id === entry.id ? entry : p));
      }
      kb.experience = kb.experience.map((experience) => {
        const linkedProjectIds = new Set(experience.linkedProjectIds ?? []);
        if (selectedExperienceIds.includes(experience.id)) linkedProjectIds.add(entry.id);
        else linkedProjectIds.delete(entry.id);
        return { ...experience, linkedProjectIds: [...linkedProjectIds] };
      });
    }, true);
    setOpen(false);
    toast.success("Saved.");
  }

  function remove(id: string) {
    mutate((kb) => {
      kb.projects = kb.projects.filter((p) => p.id !== id);
      kb.experience = kb.experience.map((experience) => ({
        ...experience,
        linkedProjectIds: (experience.linkedProjectIds ?? []).filter((projectId) => projectId !== id),
      }));
    }, true);
  }

  async function extractFromUrl() {
    if (!url.trim()) return;
    setExtracting(true);
    try {
      const res = await fetch("/api/knowledge-base/extract", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await readJsonSafely<{
        error?: string;
        draft: { name: string; subtitle?: string; stack?: string[]; tags?: string[]; text?: string };
        sourceUrl: string;
      }>(res);
      if (!res.ok) {
        toast.error(data.error || "Could not extract from that URL.");
        return;
      }
      startAdd({
        name: data.draft.name,
        subtitle: data.draft.subtitle ?? "",
        stack: data.draft.stack ?? [],
        tags: data.draft.tags ?? [],
        text: data.draft.text ?? "",
        sourceUrl: data.sourceUrl,
      });
      toast.success("Extracted - review and save.");
      setUrl("");
    } catch (error) {
      toast.error(errorText(error, "Could not extract from that URL."));
    } finally {
      setExtracting(false);
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-1 min-w-64 gap-2">
          <Input
            placeholder="Paste a GitHub repo (or any project) URL to extract a draft..."
            value={url}
            onChange={(e) => setUrl(e.target.value)}
          />
          <Button size="sm" variant="outline" onClick={extractFromUrl} disabled={extracting || !url.trim()}>
            {extracting ? "Extracting..." : "Extract"}
          </Button>
        </div>
        <Button size="sm" onClick={() => startAdd()}>
          Add project
        </Button>
      </div>

      <div className="grid gap-3 sm:grid-cols-2">
        {filteredProjects.map((p) => (
          <Card key={p.id}>
            <CardHeader>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <CardTitle className="text-sm">{p.name}</CardTitle>
                  {p.subtitle && <p className="text-xs text-muted-foreground">{p.subtitle}</p>}
                  {(p.experienceIds ?? []).length > 0 && (
                    <p className="mt-1 text-xs text-muted-foreground">
                      Linked to: {kb.experience.filter((e) => p.experienceIds?.includes(e.id)).map((e) => e.company).join(", ")}
                    </p>
                  )}
                  {p.stack.length > 0 && <p className="mt-1 text-xs text-muted-foreground">{p.stack.join(", ")}</p>}
                </div>
                <Badge variant="secondary">{categoryLabel(p.category)}</Badge>
              </div>
            </CardHeader>
            <CardContent className="flex flex-col gap-2">
              <p className="line-clamp-2 text-xs text-muted-foreground">{p.text}</p>
              <div className="flex gap-2">
                <Button size="sm" variant="outline" onClick={() => startEdit(p)}>
                  Edit
                </Button>
                <Button size="sm" variant="outline" onClick={() => remove(p.id)}>
                  Delete
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
        {filteredProjects.length === 0 && (
          <p className="col-span-full rounded-lg border border-dashed p-6 text-center text-sm text-muted-foreground">
            {kb.projects.length === 0
              ? "No projects yet. Add a project to build your Knowledge Base."
              : "No projects match your search and filters. Adjust or clear the filters to see more projects."}
          </p>
        )}
      </div>

      {editing && (
        <ProjectDialog
          key={dialogKey}
          open={open}
          onOpenChange={setOpen}
          entry={editing}
          experiences={kb.experience}
          onSave={save}
        />
      )}
    </div>
  );
}

function ProjectDialog({
  open,
  onOpenChange,
  entry,
  experiences,
  onSave,
}: {
  open: boolean;
  onOpenChange: (v: boolean) => void;
  entry: ProjectEntry;
  experiences: ExperienceEntry[];
  onSave: (p: ProjectEntry) => void;
}) {
  const [form, setForm] = useState(entry);
  const [stackText, setStackText] = useState(entry.stack.join(", "));
  const [tagsText, setTagsText] = useState(entry.tags.join(", "));

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{entry.id ? "Edit project" : "Add project"}</DialogTitle>
        </DialogHeader>
        <div className="flex max-h-[75vh] flex-col gap-4 overflow-y-auto scrollbar-hidden pr-1">
          {form.sourceUrl && <p className="text-xs text-muted-foreground">Extracted from {form.sourceUrl}</p>}
          <div className="flex flex-col gap-1">
            <Label>Name</Label>
            <Input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label>Subtitle (optional)</Label>
            <Input value={form.subtitle ?? ""} onChange={(e) => setForm({ ...form, subtitle: e.target.value })} />
          </div>
          <div className="flex flex-col gap-1">
            <Label>Tech stack (comma separated)</Label>
            <Input value={stackText} onChange={(e) => setStackText(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label>Tags (comma separated)</Label>
            <Input value={tagsText} onChange={(e) => setTagsText(e.target.value)} />
          </div>
          <div className="flex flex-col gap-1">
            <Label>Category</Label>
            <Select
              value={form.category ?? "personal-project"}
              onValueChange={(v) => setForm({ ...form, category: v as EntryCategory })}
            >
              <SelectTrigger className="w-full">
                <SelectValue>{(v: string) => categoryLabel(v as EntryCategory)}</SelectValue>
              </SelectTrigger>
              <SelectContent>
                {CATEGORY_OPTIONS.map((o) => (
                  <SelectItem key={o.value} value={o.value}>
                    {o.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="flex flex-col gap-2">
            <Label>Linked professional experience (optional)</Label>
            {experiences.length > 0 ? (
              experiences.map((experience) => (
                <div key={experience.id} className="flex items-center gap-2">
                  <Checkbox
                    id={`project-${entry.id || "new"}-${experience.id}`}
                    checked={form.experienceIds?.includes(experience.id) ?? false}
                    onCheckedChange={(checked) =>
                      setForm((previous) => ({
                        ...previous,
                        experienceIds: checked === true
                          ? [...new Set([...(previous.experienceIds ?? []), experience.id])]
                          : (previous.experienceIds ?? []).filter((id) => id !== experience.id),
                      }))
                    }
                  />
                  <Label htmlFor={`project-${entry.id || "new"}-${experience.id}`} className="font-normal">
                    {experience.company}
                  </Label>
                </div>
              ))
            ) : (
              <p className="text-xs text-muted-foreground">Add an experience before linking projects to it.</p>
            )}
          </div>
          <div className="flex flex-col gap-1">
            <Label>Description</Label>
            <Textarea rows={4} value={form.text} onChange={(e) => setForm({ ...form, text: e.target.value })} />
          </div>
        </div>
        <DialogFooter>
          <DialogClose render={<Button variant="outline">Cancel</Button>} />
          <Button
            onClick={() => {
              if (!form.name.trim()) {
                toast.error("Name is required.");
                return;
              }
              onSave({
                ...form,
                stack: stackText.split(",").map((s) => s.trim()).filter(Boolean),
                tags: tagsText.split(",").map((s) => s.trim()).filter(Boolean),
              });
            }}
          >
            Save
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

// ---------- Skills ----------

function SkillsTab({ kb, mutate }: { kb: KnowledgeBase; mutate: Mutate }) {
  function update(i: number, field: keyof SkillCategory, value: string) {
    mutate((kb) => {
      const sc = kb.skills[i];
      if (field === "items" || field === "domains") {
        sc[field] = value.split(",").map((s) => s.trim()).filter(Boolean);
      } else {
        sc.category = value;
      }
    });
  }

  function add() {
    mutate((kb) => {
      kb.skills.push({ category: "New Category", domains: [], items: [] });
    });
  }

  function remove(i: number) {
    mutate((kb) => {
      kb.skills = kb.skills.filter((_, idx) => idx !== i);
    }, true);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <Button size="sm" onClick={add}>
          Add skill category
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        {kb.skills.map((sc, i) => (
          <Card key={i}>
            <CardContent className="flex flex-col gap-2 pt-4">
              <div className="flex gap-2">
                <Input value={sc.category} onChange={(e) => update(i, "category", e.target.value)} placeholder="Category name" />
                <Button size="sm" variant="outline" onClick={() => remove(i)}>
                  Delete
                </Button>
              </div>
              <Input
                value={sc.items.join(", ")}
                onChange={(e) => update(i, "items", e.target.value)}
                placeholder="Items (comma separated)"
              />
              <Input
                value={sc.domains.join(", ")}
                onChange={(e) => update(i, "domains", e.target.value)}
                placeholder="Applies to domains (comma separated, optional)"
              />
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

// ---------- Education ----------

function EducationTab({ kb, mutate }: { kb: KnowledgeBase; mutate: Mutate }) {
  function update(i: number, patch: Partial<EducationEntry>) {
    mutate((kb) => {
      kb.education[i] = { ...kb.education[i], ...patch };
    });
  }

  function add() {
    mutate((kb) => {
      kb.education.push({
        degree: "",
        field: null,
        detail: "",
        institution: "",
        location: "",
        startYear: new Date().getFullYear(),
        endYear: new Date().getFullYear(),
      });
    });
  }

  function remove(i: number) {
    mutate((kb) => {
      kb.education = kb.education.filter((_, idx) => idx !== i);
    }, true);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <Button size="sm" onClick={add}>
          Add education
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        {kb.education.map((e, i) => (
          <Card key={i}>
            <CardContent className="grid gap-2 pt-4 sm:grid-cols-2">
              <Input value={e.degree} onChange={(ev) => update(i, { degree: ev.target.value })} placeholder="Degree" />
              <Input
                value={e.field ?? ""}
                onChange={(ev) => update(i, { field: ev.target.value || null })}
                placeholder="Field (optional)"
              />
              <Input value={e.institution} onChange={(ev) => update(i, { institution: ev.target.value })} placeholder="Institution" />
              <Input value={e.location} onChange={(ev) => update(i, { location: ev.target.value })} placeholder="Location" />
              <Input
                type="number"
                value={e.startYear || ""}
                onChange={(ev) => update(i, { startYear: Number(ev.target.value) })}
                placeholder="Start year"
              />
              <Input
                type="number"
                value={e.endYear || ""}
                onChange={(ev) => update(i, { endYear: Number(ev.target.value) })}
                placeholder="End year"
              />
              <Input
                className="sm:col-span-2"
                value={e.detail}
                onChange={(ev) => update(i, { detail: ev.target.value })}
                placeholder="Detail (e.g. CGPA, honors)"
              />
              <div>
                <Button size="sm" variant="outline" onClick={() => remove(i)}>
                  Delete
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

// ---------- Certifications ----------

function CertificationsTab({ kb, mutate }: { kb: KnowledgeBase; mutate: Mutate }) {
  function update(i: number, patch: Partial<Certification>) {
    mutate((kb) => {
      kb.certifications[i] = { ...kb.certifications[i], ...patch };
    });
  }

  function add() {
    mutate((kb) => {
      kb.certifications.push({ name: "", issuer: "", detail: null });
    });
  }

  function remove(i: number) {
    mutate((kb) => {
      kb.certifications = kb.certifications.filter((_, idx) => idx !== i);
    }, true);
  }

  return (
    <div className="flex flex-col gap-3">
      <div className="flex justify-end">
        <Button size="sm" onClick={add}>
          Add certification
        </Button>
      </div>
      <div className="flex flex-col gap-2">
        {kb.certifications.map((c, i) => (
          <Card key={i}>
            <CardContent className="grid gap-2 pt-4 sm:grid-cols-2">
              <Input value={c.name} onChange={(ev) => update(i, { name: ev.target.value })} placeholder="Name" />
              <Input value={c.issuer} onChange={(ev) => update(i, { issuer: ev.target.value })} placeholder="Issuer" />
              <Input
                className="sm:col-span-2"
                value={c.detail ?? ""}
                onChange={(ev) => update(i, { detail: ev.target.value || null })}
                placeholder="Detail (optional)"
              />
              <div>
                <Button size="sm" variant="outline" onClick={() => remove(i)}>
                  Delete
                </Button>
              </div>
            </CardContent>
          </Card>
        ))}
      </div>
    </div>
  );
}

function blankSectionValues(section: CustomKnowledgeBaseSection): Record<string, string> {
  return Object.fromEntries(section.fields.map((field) => [field.id, ""]));
}

function CustomSectionTab({
  section,
  mutate,
  onDelete,
  addRequest,
  editRequest,
}: {
  section: CustomKnowledgeBaseSection;
  mutate: Mutate;
  onDelete: (sectionId: string) => void;
  addRequest: ContentAddRequest;
  editRequest: ContentEditRequest;
}) {
  const requestedEntry = editRequest?.tab === `custom-${section.id}`
    ? section.entries.find((entry) => entry.id === editRequest.id)
    : undefined;
  const requestedAdd = addRequest?.tab === `custom-${section.id}`;
  const [formOpen, setFormOpen] = useState(Boolean(requestedEntry || requestedAdd));
  const [editingEntryId, setEditingEntryId] = useState<string | null>(requestedEntry?.id ?? null);
  const [draftValues, setDraftValues] = useState<Record<string, string>>(() =>
    requestedEntry
      ? { ...blankSectionValues(section), ...requestedEntry.values }
      : blankSectionValues(section)
  );

  function startNewEntry() {
    setEditingEntryId(null);
    setDraftValues(blankSectionValues(section));
    setFormOpen(true);
  }

  function startEditEntry(entryId: string) {
    const entry = section.entries.find((item) => item.id === entryId);
    if (!entry) return;
    setEditingEntryId(entryId);
    setDraftValues({ ...blankSectionValues(section), ...entry.values });
    setFormOpen(true);
  }

  function saveEntry() {
    const missing = section.fields.filter((field) => field.required && !draftValues[field.id]?.trim());
    if (missing.length > 0) {
      toast.error(`Complete the required field(s): ${missing.map((field) => field.label).join(", ")}.`);
      return;
    }
    if (!Object.values(draftValues).some((value) => value.trim())) {
      toast.error("Add at least one factual detail to this entry.");
      return;
    }

    const entryId = editingEntryId ?? crypto.randomUUID();
    const values = Object.fromEntries(
      section.fields.map((field) => [field.id, (draftValues[field.id] ?? "").trim()])
    );
    mutate((kb) => {
      const target = kb.customSections?.find((item) => item.id === section.id);
      if (!target) return;
      if (editingEntryId) {
        target.entries = target.entries.map((entry) => (entry.id === entryId ? { id: entryId, values } : entry));
      } else {
        target.entries.push({ id: entryId, values });
      }
    });
    setFormOpen(false);
    toast.info(`Entry ${editingEntryId ? "updated" : "added"}. Click Save changes to persist it.`);
  }

  function removeEntry(entryId: string) {
    mutate((kb) => {
      const target = kb.customSections?.find((item) => item.id === section.id);
      if (target) target.entries = target.entries.filter((entry) => entry.id !== entryId);
    });
    toast.info("Entry removed. Click Save changes to persist it.");
  }

  function setIncludedInResume(included: boolean) {
    mutate((kb) => {
      const target = kb.customSections?.find((item) => item.id === section.id);
      if (target) target.includeInResume = included;
    });
  }

  return (
    <div className="flex flex-col gap-4">
      <Card>
        <CardHeader>
          <div className="flex items-start justify-between gap-3">
            <div className="flex flex-col gap-1">
              <CardTitle className="text-sm">{section.title}</CardTitle>
              {section.description && <p className="text-sm text-muted-foreground">{section.description}</p>}
              <p className="text-xs text-muted-foreground">
                AI designed these fields and prefilled facts directly stated in your brief. Complete only missing details
                and verify entries before including them in a resume.
              </p>
            </div>
            <div className="flex shrink-0 flex-col items-end gap-2">
              <label className="flex cursor-pointer items-center gap-2 text-sm">
                <Checkbox
                  checked={section.includeInResume === true}
                  onCheckedChange={(checked) => setIncludedInResume(checked === true)}
                  aria-label={`Include ${section.title} in generated resumes`}
                />
                Include in generated resumes
              </label>
              <Button type="button" size="sm" variant="outline" onClick={() => onDelete(section.id)}>
                Delete section
              </Button>
            </div>
          </div>
        </CardHeader>
        <CardContent className="flex flex-col gap-3">
          <div className="flex justify-end">
            <Button type="button" size="sm" onClick={startNewEntry}>
              Add entry
            </Button>
          </div>
          {formOpen && (
            <Card>
              <CardHeader>
                <CardTitle className="text-sm">{editingEntryId ? "Edit entry" : "New entry"}</CardTitle>
              </CardHeader>
              <CardContent className="grid gap-3 sm:grid-cols-2">
                {section.fields.map((field) => (
                  <div
                    key={field.id}
                    className={`flex flex-col gap-1 ${field.type === "textarea" ? "sm:col-span-2" : ""}`}
                  >
                    <Label htmlFor={`${section.id}-${field.id}`}>
                      {field.label}
                      {field.required ? " *" : ""}
                    </Label>
                    {field.type === "textarea" ? (
                      <Textarea
                        id={`${section.id}-${field.id}`}
                        rows={3}
                        placeholder={field.placeholder}
                        value={draftValues[field.id] ?? ""}
                        onChange={(event) =>
                          setDraftValues((current) => ({ ...current, [field.id]: event.target.value }))
                        }
                      />
                    ) : (
                      <Input
                        id={`${section.id}-${field.id}`}
                        type={field.type === "year" ? "number" : field.type}
                        placeholder={field.placeholder}
                        value={draftValues[field.id] ?? ""}
                        onChange={(event) =>
                          setDraftValues((current) => ({ ...current, [field.id]: event.target.value }))
                        }
                      />
                    )}
                    {field.helpText && <p className="text-xs text-muted-foreground">{field.helpText}</p>}
                  </div>
                ))}
                <div className="flex gap-2 sm:col-span-2">
                  <Button type="button" size="sm" onClick={saveEntry}>
                    Save entry
                  </Button>
                  <Button type="button" size="sm" variant="outline" onClick={() => setFormOpen(false)}>
                    Cancel
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}

          {section.entries.length === 0 ? (
            <p className="rounded-md border border-dashed p-6 text-center text-sm text-muted-foreground">
              No entries yet. Add factual details to start building this section.
            </p>
          ) : (
            <div className="grid gap-3 sm:grid-cols-2">
              {section.entries.map((entry) => (
                <Card key={entry.id}>
                  <CardContent className="flex flex-col gap-3 pt-4">
                    <dl className="grid gap-2">
                      {section.fields
                        .filter((field) => entry.values[field.id]?.trim())
                        .map((field) => (
                          <div key={field.id}>
                            <dt className="text-xs font-medium text-muted-foreground">{field.label}</dt>
                            <dd className="whitespace-pre-wrap text-sm">{entry.values[field.id]}</dd>
                          </div>
                        ))}
                    </dl>
                    <div className="flex gap-2">
                      <Button type="button" size="sm" variant="outline" onClick={() => startEditEntry(entry.id)}>
                        Edit
                      </Button>
                      <Button type="button" size="sm" variant="outline" onClick={() => removeEntry(entry.id)}>
                        Delete
                      </Button>
                    </div>
                  </CardContent>
                </Card>
              ))}
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
