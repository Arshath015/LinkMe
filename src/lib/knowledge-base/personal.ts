import "server-only";
import fs from "node:fs/promises";
import path from "node:path";
import seedProfile from "@/data/knowledge-base/profile.json";
import { readUserFile, readUserJson, writeUserFile, writeUserJson, type UserDataScope } from "@/lib/store";
import { ALL_KNOWLEDGE_BASES } from "./types";
import type { KnowledgeBase, Profile } from "./types";

const PERSONAL_INFO_KEY = "knowledge-base/personal-info.json";
const PERSONAL_PHOTO_KEY = "knowledge-base/profile-photo";
const IMAGE_TYPES = new Set(["image/jpeg", "image/png"]);

export type PersonalInformation = Pick<Profile, "name" | "contact" | "location" | "gulf"> & {
  photoMimeType: "image/jpeg" | "image/png" | null;
  portfolioLinks: PortfolioLink[];
};

export interface PortfolioLink {
  id: string;
  label: string;
  url: string;
  trackIds: string[];
}

function isPortfolioLinks(value: unknown): value is PortfolioLink[] {
  return Array.isArray(value) && value.every((link) =>
    typeof link === "object" &&
    link !== null &&
    typeof link.id === "string" &&
    typeof link.label === "string" &&
    typeof link.url === "string" &&
    Array.isArray(link.trackIds) &&
    link.trackIds.every((trackId: unknown) => typeof trackId === "string")
  );
}

function isPersonalInformation(value: unknown): value is PersonalInformation {
  if (!value || typeof value !== "object") return false;
  const info = value as Partial<PersonalInformation>;
  return (
    typeof info.name === "string" &&
    typeof info.contact === "object" &&
    info.contact !== null &&
    typeof info.location === "object" &&
    info.location !== null &&
    typeof info.gulf === "object" &&
    info.gulf !== null &&
    (info.photoMimeType === null || (typeof info.photoMimeType === "string" && IMAGE_TYPES.has(info.photoMimeType))) &&
    (info.portfolioLinks === undefined || isPortfolioLinks(info.portfolioLinks))
  );
}

function legacyPortfolioLinks(contact: Profile["contact"]): PortfolioLink[] {
  const savedPortfolios = contact.portfolios?.filter(({ label, url }) => label.trim() && url.trim());
  if (savedPortfolios?.length) {
    return savedPortfolios.map((link, index) => ({
      id: `legacy-portfolio-${index + 1}`,
      label: link.label,
      url: link.url,
      trackIds: [ALL_KNOWLEDGE_BASES],
    }));
  }
  const url = contact.portfolio.trim();
  return url ? [{ id: "legacy-portfolio", label: "Portfolio", url, trackIds: [ALL_KNOWLEDGE_BASES] }] : [];
}

function fromProfile(profile: Profile): PersonalInformation {
  return {
    name: profile.name,
    contact: structuredClone(profile.contact),
    location: structuredClone(profile.location),
    gulf: structuredClone(profile.gulf),
    photoMimeType: null,
    portfolioLinks: legacyPortfolioLinks(profile.contact),
  };
}

export async function getSavedPersonalInformation(scope: UserDataScope): Promise<PersonalInformation | null> {
  const value = await readUserJson<unknown>(scope, PERSONAL_INFO_KEY);
  if (value === null) return null;
  if (!isPersonalInformation(value)) throw new Error("The saved personal profile is invalid.");
  return {
    ...value,
    portfolioLinks: value.portfolioLinks ?? legacyPortfolioLinks(value.contact),
  };
}

export async function getPersonalInformation(scope: UserDataScope): Promise<PersonalInformation> {
  const saved = await getSavedPersonalInformation(scope);
  if (saved) return saved;

  const coreKnowledgeBase = await readUserJson<KnowledgeBase>(scope, "knowledge-base/kb.json");
  if (coreKnowledgeBase) return fromProfile(coreKnowledgeBase.profile);
  if (scope === "legacy") return fromProfile(seedProfile as Profile);
  throw new Error("The Core AI Knowledge Base is unavailable for personal profile setup.");
}

export async function savePersonalInformation(
  scope: UserDataScope,
  input: Omit<PersonalInformation, "photoMimeType">
): Promise<PersonalInformation> {
  const current = await getPersonalInformation(scope);
  const next: PersonalInformation = {
    name: input.name.trim(),
    contact: input.contact,
    location: input.location,
    gulf: { ...input.gulf, photoAsset: current.gulf.photoAsset },
    photoMimeType: current.photoMimeType,
    portfolioLinks: input.portfolioLinks.map((link) => ({
      ...link,
      label: link.label.trim(),
      url: link.url.trim(),
    })),
  };
  await writeUserJson(scope, PERSONAL_INFO_KEY, next);
  return next;
}

export async function savePersonalPhoto(
  scope: UserDataScope,
  data: Buffer,
  mimeType: "image/jpeg" | "image/png"
): Promise<void> {
  await writeUserFile(scope, PERSONAL_PHOTO_KEY, data, mimeType);
  const current = await getPersonalInformation(scope);
  await writeUserJson(scope, PERSONAL_INFO_KEY, { ...current, photoMimeType: mimeType });
}

export interface ProfilePhoto {
  data: Buffer;
  mimeType: "image/jpeg" | "image/png";
}

export async function getProfilePhoto(scope: UserDataScope): Promise<ProfilePhoto | null> {
  const info = await getPersonalInformation(scope);
  if (info.photoMimeType) {
    const data = await readUserFile(scope, PERSONAL_PHOTO_KEY);
    if (!data) throw new Error("The saved profile photo could not be found.");
    return { data, mimeType: info.photoMimeType };
  }

  const asset = path.basename(info.gulf.photoAsset || "");
  if (!asset) return null;
  const assetPath = path.join(process.cwd(), "src", "data", "assets", asset);
  try {
    const data = await fs.readFile(assetPath);
    const mimeType = asset.toLowerCase().endsWith(".png") ? "image/png" : "image/jpeg";
    return { data, mimeType };
  } catch (error) {
    if (error instanceof Error && "code" in error && error.code === "ENOENT") return null;
    throw error;
  }
}
