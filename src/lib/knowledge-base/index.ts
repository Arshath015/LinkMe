import "server-only";
import { randomUUID } from "node:crypto";
import profile from "@/data/knowledge-base/profile.json";
import creativeProfile from "@/data/knowledge-base/creative-profile.json";
import education from "@/data/knowledge-base/education.json";
import certifications from "@/data/knowledge-base/certifications.json";
import experience from "@/data/knowledge-base/experience.json";
import projects from "@/data/knowledge-base/projects.json";
import skills from "@/data/knowledge-base/skills.json";
import publicationsAndLeadership from "@/data/knowledge-base/publications-and-leadership.json";
import coverLetterReference from "@/data/knowledge-base/cover-letter-reference.json";
import migrations from "@/data/knowledge-base/creative-migrations.json";
import {
  createUserJsonIfAbsent,
  readUserJson,
  writeUserJson,
  type UserDataScope,
} from "@/lib/store";
import { normalizeKnowledgeBaseEntries } from "./project-links";
import { visibleKnowledgeBase } from "./visibility";
import { getPersonalInformation } from "./personal";
import type { KnowledgeBase, KnowledgeBaseTrack, ResumeTrack } from "./types";

export {
  getPersonalInformation,
  getProfilePhoto,
  savePersonalInformation,
  savePersonalPhoto,
} from "./personal";
export type { PersonalInformation, PortfolioLink, ProfilePhoto } from "./personal";

/**
 * The version-controlled JSON under src/data/knowledge-base is the seed for
 * the reserved legacy owner account only. Every other account starts with its
 * own empty or imported Knowledge Base under its user-specific storage scope.
 * Live Knowledge Bases are persisted through the same Blob/local store used by
 * generation history, so edits survive redeploys.
 *
 * Async (not the plain object export this used to be) because the first read
 * in a given store needs an I/O round trip; every call site is already inside
 * an async pipeline, so this doesn't change call-site risk, just signatures.
 */
const SEED_KB: KnowledgeBase = {
  profile,
  education,
  certifications,
  experience,
  projects: projects as KnowledgeBase["projects"],
  skills,
  publicationsAndLeadership,
  coverLetterReference,
} as unknown as KnowledgeBase;

const CREATIVE_SEED_KB: KnowledgeBase = {
  ...SEED_KB,
  profile: {
    ...SEED_KB.profile,
    taglines: creativeProfile.taglines,
    summaryVariants: creativeProfile.summaryVariants,
  },
  experience: creativeProfile.experience as KnowledgeBase["experience"],
  projects: creativeProfile.projects as KnowledgeBase["projects"],
  skills: creativeProfile.skills as KnowledgeBase["skills"],
  certifications: creativeProfile.certifications as KnowledgeBase["certifications"],
};

const KB_KEYS: Record<ResumeTrack, { current: string; backup: string }> = {
  "core-ai": { current: "knowledge-base/kb.json", backup: "knowledge-base/kb.backup.json" },
  "creative-ai": {
    current: "knowledge-base/creative-kb.json",
    backup: "knowledge-base/creative-kb.backup.json",
  },
};
const TRACKS_KEY = "knowledge-base/tracks.json";
const VERSION_HISTORY_KEY = (track: ResumeTrack) => `knowledge-base/history/${track}/index.json`;
const VERSION_KEY = (track: ResumeTrack, id: string) => `knowledge-base/history/${track}/${id}.json`;
const BUILT_IN_TRACKS: KnowledgeBaseTrack[] = [
  { id: "core-ai", label: "Core AI" },
  { id: "creative-ai", label: "Creative AI" },
];

export interface KnowledgeBaseVersionSummary {
  id: string;
  versionNumber: number;
  savedAt: string;
}

interface KnowledgeBaseVersion extends KnowledgeBaseVersionSummary {
  track: ResumeTrack;
  knowledgeBase: KnowledgeBase;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export class KnowledgeBaseTrackError extends Error {
  constructor(message: string, readonly status: number) {
    super(message);
    this.name = "KnowledgeBaseTrackError";
  }
}

function trackKeys(track: ResumeTrack) {
  return KB_KEYS[track] ?? {
    current: `knowledge-base/tracks/${track}.json`,
    backup: `knowledge-base/tracks/${track}.backup.json`,
  };
}

function customTrackId(label: string): string {
  return label.toLowerCase().trim().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
}

export async function listKnowledgeBaseTracks(scope: UserDataScope): Promise<KnowledgeBaseTrack[]> {
  const stored = await readUserJson<unknown>(scope, TRACKS_KEY);
  const defaultTracks = scope === "legacy"
    ? BUILT_IN_TRACKS
    : [{ ...BUILT_IN_TRACKS[0], label: "Unnamed" }];
  if (stored === null) {
    if (scope !== "legacy") {
      const kb = await readUserJson<KnowledgeBase>(scope, "knowledge-base/kb.json");
      const careerPath = typeof kb?.careerPath === "string" ? kb.careerPath.trim() : "";
      if (careerPath) defaultTracks[0].label = careerPath.slice(0, 50);
    }
    return defaultTracks.map((track) => ({ ...track }));
  }
  if (!Array.isArray(stored)) throw new Error("The Knowledge Base type list is invalid.");

  const ids = new Set(defaultTracks.map((track) => track.id));
  const defaultOverrides = new Map<string, string>();
  const customTracks: KnowledgeBaseTrack[] = [];
  for (const value of stored) {
    if (scope !== "legacy" && isRecord(value) && value.id === "creative-ai") continue;
    if (isRecord(value) && typeof value.id === "string" && ids.has(value.id)) {
      if (typeof value.label !== "string" || !value.label.trim() || value.label.length > 50) {
        throw new Error("The Knowledge Base type list contains an invalid entry.");
      }
      defaultOverrides.set(value.id, value.label);
      continue;
    }
    if (
      !value ||
      typeof value !== "object" ||
      !("id" in value) ||
      !("label" in value) ||
      typeof value.id !== "string" ||
      !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value.id) ||
      value.id.length > 64 ||
      typeof value.label !== "string" ||
      !value.label.trim() ||
      value.label.length > 50 ||
      ids.has(value.id) ||
      (scope !== "legacy" && value.id === "creative-ai")
    ) {
      throw new Error("The Knowledge Base type list contains an invalid entry.");
    }
    ids.add(value.id);
    customTracks.push(value as KnowledgeBaseTrack);
  }
  return [
    ...defaultTracks.map((track) => ({ ...track, label: defaultOverrides.get(track.id) ?? track.label })),
    ...customTracks,
  ];
}

export async function hasKnowledgeBaseTrack(scope: UserDataScope, track: ResumeTrack): Promise<boolean> {
  if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(track) || track.length > 64) return false;
  return (await listKnowledgeBaseTracks(scope)).some((item) => item.id === track);
}

export async function createKnowledgeBaseTrack(
  scope: UserDataScope,
  label: string,
  sourceTrackId?: ResumeTrack
): Promise<KnowledgeBaseTrack> {
  const cleanLabel = label.trim();
  const id = customTrackId(cleanLabel);
  if (!cleanLabel || cleanLabel.length > 50 || !id || id.length > 64) {
    throw new KnowledgeBaseTrackError("Enter a Knowledge Base name of 1–50 characters using letters or numbers.", 400);
  }

  const tracks = await listKnowledgeBaseTracks(scope);
  if (tracks.some((track) => track.id === id || track.label.toLowerCase() === cleanLabel.toLowerCase())) {
    throw new KnowledgeBaseTrackError("A Knowledge Base with that name already exists.", 409);
  }

  let initialKnowledgeBase: KnowledgeBase;
  if (sourceTrackId) {
    if (!(await hasKnowledgeBaseTrack(scope, sourceTrackId))) {
      throw new KnowledgeBaseTrackError("Choose an existing Knowledge Base to copy.", 400);
    }
    initialKnowledgeBase = await getKnowledgeBase(sourceTrackId, scope);
  } else {
    initialKnowledgeBase = createEmptyKnowledgeBase();
  }

  const created: KnowledgeBaseTrack = {
    id,
    label: cleanLabel,
    createdAt: new Date().toISOString(),
    ...(sourceTrackId ? { sourceTrackId } : {}),
  };
  const prepared = prepareKnowledgeBase(initialKnowledgeBase, id, scope);
  await writeUserJson(scope, trackKeys(id).current, prepared);
  await saveKnowledgeBaseVersion(prepared, id, scope);
  await writeUserJson(
    scope,
    TRACKS_KEY,
    [...tracks.filter((track) => !BUILT_IN_TRACKS.some((builtIn) => builtIn.id === track.id)), created]
  );
  return created;
}

export async function renameKnowledgeBaseTrack(
  scope: UserDataScope,
  trackId: ResumeTrack,
  label: string
): Promise<KnowledgeBaseTrack> {
  const cleanLabel = label.trim();
  if (!cleanLabel || cleanLabel.length > 50) {
    throw new KnowledgeBaseTrackError("Enter a Knowledge Base name of 1–50 characters.", 400);
  }
  const tracks = await listKnowledgeBaseTracks(scope);
  const current = tracks.find((track) => track.id === trackId);
  if (!current) throw new KnowledgeBaseTrackError("That Knowledge Base type is not available.", 404);
  if (tracks.some((track) => track.id !== trackId && track.label.toLowerCase() === cleanLabel.toLowerCase())) {
    throw new KnowledgeBaseTrackError("A Knowledge Base with that name already exists.", 409);
  }
  const defaultIds = new Set(
    (scope === "legacy" ? BUILT_IN_TRACKS : [BUILT_IN_TRACKS[0]]).map((track) => track.id)
  );
  const stored = await readUserJson<unknown>(scope, TRACKS_KEY);
  const custom = Array.isArray(stored)
    ? stored.filter((value) => isRecord(value) && typeof value.id === "string" && !defaultIds.has(value.id))
    : [];
  await writeUserJson(scope, TRACKS_KEY, [
    ...custom,
    ...tracks.filter((track) => defaultIds.has(track.id)).map((track) => ({
      id: track.id,
      label: track.id === trackId ? cleanLabel : track.label,
    })),
  ]);
  return { ...current, label: cleanLabel };
}

function appendUniqueStrings(target: string[], additions: string[]) {
  const existing = new Set(target.map((item) => item.toLowerCase()));
  for (const item of additions) {
    if (!existing.has(item.toLowerCase())) {
      target.push(item);
      existing.add(item.toLowerCase());
    }
  }
}

function mergeCreativeSeedUpdates(kb: KnowledgeBase): KnowledgeBase {
  for (const { experienceId, bulletId } of migrations.addedBullets as { experienceId: string; bulletId: string }[]) {
    const seedBullet = CREATIVE_SEED_KB.experience
      .find((entry) => entry.id === experienceId)
      ?.bullets.find((bullet) => bullet.id === bulletId);
    const experience = kb.experience.find((entry) => entry.id === experienceId);
    if (seedBullet && experience && !experience.bullets.some((bullet) => bullet.id === bulletId)) {
      experience.bullets.push(structuredClone(seedBullet));
    }
  }

  for (const projectId of migrations.addedProjectIds as string[]) {
    const seedProject = CREATIVE_SEED_KB.projects.find((project) => project.id === projectId);
    if (seedProject && !kb.projects.some((project) => project.id === projectId)) {
      kb.projects.push(structuredClone(seedProject));
    }
  }

  const seedSkills = CREATIVE_SEED_KB.skills.find((category) => category.category === migrations.addedSkillCategory);
  if (seedSkills) {
    const skills = kb.skills.find((category) => category.category === migrations.addedSkillCategory);
    if (!skills) {
      kb.skills.push(structuredClone(seedSkills));
    } else {
      const existingItems = new Set(skills.items.map((item) => item.toLowerCase()));
      skills.items.push(...seedSkills.items.filter((item) => !existingItems.has(item.toLowerCase())));
    }
  }

  const seedModelSkills = CREATIVE_SEED_KB.skills.find(
    (category) => category.category === "Generative AI & Computer Vision"
  );
  const modelSkills = kb.skills.find((category) => category.category === "Generative AI & Computer Vision");
  if (seedModelSkills) {
    if (!modelSkills) kb.skills.push(structuredClone(seedModelSkills));
    else appendUniqueStrings(modelSkills.items, (migrations.commercialModelTools as string[]));
  }

  const seedStampOsBullet = CREATIVE_SEED_KB.experience
    .find((entry) => entry.id === migrations.experienceId)
    ?.bullets.find((bullet) => bullet.id === migrations.stampOsId);
  const stampOsBullet = kb.experience
    .find((entry) => entry.id === migrations.experienceId)
    ?.bullets.find((bullet) => bullet.id === migrations.stampOsId);
  if (seedStampOsBullet && stampOsBullet) {
    appendUniqueStrings(stampOsBullet.tags, seedStampOsBullet.tags);
    const missingTools = (migrations.commercialModelTools as string[]).filter(
      (tool) => !stampOsBullet.text.toLowerCase().includes(tool.toLowerCase())
    );
    if (missingTools.length > 0) {
      stampOsBullet.text = `${stampOsBullet.text.trim()} ${migrations.toolingSentencePrefix}${missingTools.join(", ")}.`;
    }
  }

  const seedStampOsProject = CREATIVE_SEED_KB.projects.find((project) => project.id === migrations.stampOsId);
  const stampOsProject = kb.projects.find((project) => project.id === migrations.stampOsId);
  if (seedStampOsProject && stampOsProject) {
    appendUniqueStrings(stampOsProject.stack, seedStampOsProject.stack);
    appendUniqueStrings(stampOsProject.tags, seedStampOsProject.tags);
    const missingTools = (migrations.commercialModelTools as string[]).filter(
      (tool) => !stampOsProject.text.toLowerCase().includes(tool.toLowerCase())
    );
    if (missingTools.length > 0) {
      stampOsProject.text = `${stampOsProject.text.trim()} ${migrations.toolingSentencePrefix}${missingTools.join(", ")}.`;
    }
  }

  return kb;
}

function prepareKnowledgeBase(
  kb: KnowledgeBase,
  track: ResumeTrack,
  scope: UserDataScope
): KnowledgeBase {
  const prepared = normalizeKnowledgeBaseEntries(structuredClone(kb));
  if (scope !== "legacy") return prepared;
  if (track === "creative-ai") return mergeCreativeSeedUpdates(prepared);
  if (track !== "core-ai") return prepared;

  const creativeExperience = CREATIVE_SEED_KB.experience.find((entry) => entry.id === migrations.experienceId);
  const creativeBullet = creativeExperience?.bullets.find((bullet) => bullet.id === migrations.motionGraphicsBulletId);
  const targetExperience = prepared.experience.find((entry) => entry.id === migrations.experienceId);
  if (targetExperience && creativeBullet && !targetExperience.bullets.some((bullet) => bullet.id === creativeBullet.id)) {
    targetExperience.bullets.push(structuredClone(creativeBullet));
  }

  const creativeProject = CREATIVE_SEED_KB.projects.find((project) => project.id === migrations.motionGraphicsProjectId);
  const project = prepared.projects.find((entry) => entry.id === migrations.motionGraphicsProjectId);
  const detailMarker = migrations.motionGraphicsDetailMarker;
  if (project && creativeProject && !project.text.toLowerCase().includes(detailMarker)) {
    project.text = `${project.text.trim()} ${migrations.motionGraphicsDetail}`;
  }

  return prepared;
}

function withSharedPersonalInformation(
  kb: KnowledgeBase,
  info: Awaited<ReturnType<typeof getPersonalInformation>>,
  track: ResumeTrack
) {
  const portfolioLinks = info.portfolioLinks
    .filter((link) => link.url.trim() && (link.trackIds.includes("*") || link.trackIds.includes(track)))
    .map(({ label, url }) => ({ label, url }));
  return {
    ...kb,
    profile: {
      ...kb.profile,
      name: info.name,
      contact: {
        ...structuredClone(info.contact),
        portfolio: portfolioLinks[0]?.url ?? "",
        portfolios: portfolioLinks,
      },
      location: structuredClone(info.location),
      gulf: {
        ...structuredClone(info.gulf),
        photoAsset: info.photoMimeType ? "account-profile-photo" : info.gulf.photoAsset,
      },
    },
  };
}

export function createEmptyKnowledgeBase(fullName = "", email = ""): KnowledgeBase {
  return {
    profile: {
      name: fullName,
      contact: { phone: "", email, linkedin: "", github: "", portfolio: "" },
      location: { city: "", country: "" },
      taglines: {},
      summaryVariants: {},
      gulf: {
        nationality: "",
        passportNo: "",
        maritalStatus: "",
        currentLocationLabel: "",
        availability: "",
        languages: [],
        willingToRelocate: "",
        photoAsset: "",
      },
    },
    education: [],
    certifications: [],
    experience: [],
    projects: [],
    skills: [],
    publicationsAndLeadership: {
      publications: [],
      leadership: [],
      languagesAndLicense: { languages: [], drivingLicense: "" },
    },
    customSections: [],
    sectionVisibility: {
      personal: true,
      experience: true,
      projects: true,
      skills: true,
      education: true,
      certifications: true,
    },
    suggestedSections: [],
    coverLetterReference: {
      salutation: "Dear Hiring Manager,",
      closing: "",
      signOff: fullName,
      toneNotes: [],
      referenceLetterFullText: "",
    },
  };
}

export function hasResumeContent(kb: KnowledgeBase): boolean {
  const visible = visibleKnowledgeBase(kb);
  return Boolean(
    visible.profile.summaryVariants &&
      Object.values(visible.profile.summaryVariants).some((value) => value.trim()) ||
      visible.experience.some((entry) => entry.bullets.some((bullet) => bullet.text.trim())) ||
      visible.projects.some((project) => project.text.trim()) ||
      visible.skills.some((category) => category.items.some((item) => item.trim())) ||
      visible.education.some((entry) => entry.degree || entry.institution || entry.detail) ||
      visible.certifications.some((entry) => entry.name) ||
      (visible.customSections ?? []).some((section) =>
        section.entries.some((entry) => Object.values(entry.values).some((value) => value.trim()))
      )
  );
}

export async function getKnowledgeBase(
  track: ResumeTrack = "core-ai",
  scope: UserDataScope = "legacy"
): Promise<KnowledgeBase> {
  if (!(await hasKnowledgeBaseTrack(scope, track))) {
    throw new Error("That Knowledge Base type is not available for this account.");
  }
  const keys = trackKeys(track);
  const stored = await readUserJson<KnowledgeBase>(scope, keys.current);
  if (scope !== "legacy") {
    if (stored) {
      return withSharedPersonalInformation(
        prepareKnowledgeBase(stored, track, scope),
        await getPersonalInformation(scope),
        track
      );
    }
    if (track === "core-ai" || track === "creative-ai") {
      return withSharedPersonalInformation(createEmptyKnowledgeBase(), await getPersonalInformation(scope), track);
    }
    throw new Error("The selected Knowledge Base could not be found.");
  }
  const seed = track === "creative-ai" ? CREATIVE_SEED_KB : track === "core-ai" ? SEED_KB : null;
  if (!stored && !seed) throw new Error("The selected Knowledge Base could not be found.");
  const prepared = prepareKnowledgeBase(stored ?? seed!, track, scope);
  if (stored && JSON.stringify(prepared) !== JSON.stringify(stored)) {
    if (!(await readUserJson<KnowledgeBase>(scope, keys.backup))) {
      await writeUserJson(scope, keys.backup, stored);
    }
    await saveKnowledgeBaseVersion(stored, track, scope);
    await writeUserJson(scope, keys.current, prepared);
    await saveKnowledgeBaseVersion(prepared, track, scope);
  }
  return withSharedPersonalInformation(prepared, await getPersonalInformation(scope), track);
}

/**
 * Keeps one rollback copy (the version being replaced) before overwriting -
 * cheap insurance against a bad client-side write (e.g. a stale/incomplete
 * payload) silently clobbering real curated data with no way back.
 */
export async function updateKnowledgeBase(
  kb: KnowledgeBase,
  track: ResumeTrack = "core-ai",
  scope: UserDataScope = "legacy",
  expectedCurrent?: KnowledgeBase
): Promise<void> {
  if (!(await hasKnowledgeBaseTrack(scope, track))) {
    throw new Error("That Knowledge Base type is not available for this account.");
  }
  const keys = trackKeys(track);
  const previous = await readUserJson<KnowledgeBase>(scope, keys.current);
  if (expectedCurrent) {
    if (!previous) throw new Error("The Knowledge Base changed during synchronization; no edits were applied.");
    const personal = await getPersonalInformation(scope);
    const currentView = withSharedPersonalInformation(
      prepareKnowledgeBase(previous, track, scope),
      personal,
      track
    );
    if (JSON.stringify(currentView) !== JSON.stringify(expectedCurrent)) {
      throw new Error("The Knowledge Base changed during synchronization; no edits were applied.");
    }
  }
  const prepared = prepareKnowledgeBase(kb, track, scope);
  if (previous && JSON.stringify(previous) !== JSON.stringify(prepared)) {
    await writeUserJson(scope, keys.backup, previous);
    await saveKnowledgeBaseVersion(previous, track, scope);
  } else if (!previous && scope === "legacy" && (track === "core-ai" || track === "creative-ai")) {
    const seed = getSeedKnowledgeBase(track, scope);
    if (JSON.stringify(seed) !== JSON.stringify(prepared)) {
      await writeUserJson(scope, keys.backup, seed);
      await saveKnowledgeBaseVersion(seed, track, scope);
    }
  }
  await writeUserJson(scope, keys.current, prepared);
  await saveKnowledgeBaseVersion(prepared, track, scope);
}

export async function restoreKnowledgeBaseBackup(
  track: ResumeTrack = "core-ai",
  scope: UserDataScope = "legacy"
): Promise<KnowledgeBase | null> {
  if (!(await hasKnowledgeBaseTrack(scope, track))) {
    throw new Error("That Knowledge Base type is not available for this account.");
  }
  const keys = trackKeys(track);
  const backup = await readUserJson<KnowledgeBase>(scope, keys.backup);
  if (!backup) return null;
  const restored = prepareKnowledgeBase(backup, track, scope);
  await updateKnowledgeBase(restored, track, scope);
  return restored;
}

async function saveKnowledgeBaseVersion(
  knowledgeBase: KnowledgeBase,
  track: ResumeTrack,
  scope: UserDataScope
): Promise<void> {
  const history =
    (await readUserJson<KnowledgeBaseVersionSummary[]>(scope, VERSION_HISTORY_KEY(track))) ?? [];
  const latest = [...history].sort((a, b) => b.versionNumber - a.versionNumber)[0];
  if (latest) {
    const latestVersion = await readUserJson<KnowledgeBaseVersion>(
      scope,
      VERSION_KEY(track, latest.id)
    );
    if (latestVersion && JSON.stringify(latestVersion.knowledgeBase) === JSON.stringify(knowledgeBase)) {
      return;
    }
  }
  const versionNumber = history.reduce((max, entry) => Math.max(max, entry.versionNumber), 0) + 1;
  const summary: KnowledgeBaseVersionSummary = {
    id: randomUUID(),
    versionNumber,
    savedAt: new Date().toISOString(),
  };
  const version: KnowledgeBaseVersion = { ...summary, track, knowledgeBase };
  await createUserJsonIfAbsent(scope, VERSION_KEY(track, summary.id), version);
  await writeUserJson(scope, VERSION_HISTORY_KEY(track), [summary, ...history]);
}

export async function listKnowledgeBaseVersions(
  track: ResumeTrack = "core-ai",
  scope: UserDataScope = "legacy"
): Promise<KnowledgeBaseVersionSummary[]> {
  if (!(await hasKnowledgeBaseTrack(scope, track))) {
    throw new Error("That Knowledge Base type is not available for this account.");
  }
  const history =
    (await readUserJson<KnowledgeBaseVersionSummary[]>(scope, VERSION_HISTORY_KEY(track))) ?? [];
  return [...history].sort((a, b) => b.versionNumber - a.versionNumber);
}

export async function getKnowledgeBaseVersion(
  versionId: string,
  track: ResumeTrack = "core-ai",
  scope: UserDataScope = "legacy"
): Promise<KnowledgeBaseVersion | null> {
  if (!(await hasKnowledgeBaseTrack(scope, track))) {
    throw new Error("That Knowledge Base type is not available for this account.");
  }
  const history = await listKnowledgeBaseVersions(track, scope);
  if (!history.some((entry) => entry.id === versionId)) return null;
  return readUserJson<KnowledgeBaseVersion>(scope, VERSION_KEY(track, versionId));
}

export async function restoreKnowledgeBaseVersion(
  versionId: string,
  track: ResumeTrack = "core-ai",
  scope: UserDataScope = "legacy"
): Promise<KnowledgeBase | null> {
  const version = await getKnowledgeBaseVersion(versionId, track, scope);
  if (!version) return null;
  const restored = prepareKnowledgeBase(version.knowledgeBase, track, scope);
  await updateKnowledgeBase(restored, track, scope);
  return restored;
}

/** The bundled seed, for a "reset to original" option in the editor. */
export function getSeedKnowledgeBase(
  track: ResumeTrack = "core-ai",
  scope: UserDataScope = "legacy"
): KnowledgeBase {
  if (scope !== "legacy") return createEmptyKnowledgeBase();
  if (track === "creative-ai") return prepareKnowledgeBase(CREATIVE_SEED_KB, track, scope);
  if (track === "core-ai") return prepareKnowledgeBase(SEED_KB, track, scope);
  return createEmptyKnowledgeBase();
}
