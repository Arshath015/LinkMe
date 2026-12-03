import { NextRequest, NextResponse } from "next/server";
import { getPersonalInformation, listKnowledgeBaseTracks, savePersonalInformation } from "@/lib/knowledge-base";
import { ALL_KNOWLEDGE_BASES } from "@/lib/knowledge-base/types";
import type { PersonalInformation } from "@/lib/knowledge-base/personal";
import { getAuthenticatedAccount } from "@/lib/session";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOnlyStrings(value: unknown, fields: string[]): value is Record<string, string> {
  return (
    isRecord(value) &&
    fields.every((field) => typeof value[field] === "string" && value[field].length <= 500)
  );
}

function isWebUrl(value: string): boolean {
  try {
    const url = new URL(value);
    return url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

function isPersonalInformationInput(value: unknown, availableTrackIds: Set<string>): value is Omit<PersonalInformation, "photoMimeType"> {
  if (!isRecord(value) || typeof value.name !== "string" || !value.name.trim() || value.name.trim().length > 120) {
    return false;
  }
  if (!hasOnlyStrings(value.contact, ["phone", "email", "linkedin", "github", "portfolio"])) return false;
  if (!hasOnlyStrings(value.location, ["city", "country"])) return false;
  if (!Array.isArray(value.portfolioLinks) || value.portfolioLinks.length > 30) return false;
  const linkIds = new Set<string>();
  const portfolioLinksValid = value.portfolioLinks.every((link) => {
    if (
      !isRecord(link) ||
      typeof link.id !== "string" ||
      !/^[a-z\d-]{1,100}$/i.test(link.id) ||
      linkIds.has(link.id) ||
      typeof link.label !== "string" ||
      !link.label.trim() ||
      link.label.length > 80 ||
      typeof link.url !== "string" ||
      link.url.length > 500 ||
      (link.url.trim() !== "" && !isWebUrl(link.url.trim())) ||
      !Array.isArray(link.trackIds) ||
      link.trackIds.length === 0 ||
      link.trackIds.length > availableTrackIds.size
    ) return false;
    if (link.trackIds.includes(ALL_KNOWLEDGE_BASES) && link.trackIds.length !== 1) return false;
    linkIds.add(link.id);
    const assigned = new Set<string>();
    return link.trackIds.every((trackId) => {
      if (
        typeof trackId !== "string" ||
        assigned.has(trackId) ||
        (trackId !== ALL_KNOWLEDGE_BASES && !availableTrackIds.has(trackId))
      ) return false;
      assigned.add(trackId);
      return true;
    });
  });
  if (!portfolioLinksValid) return false;
  const gulf = value.gulf;
  if (!isRecord(gulf)) return false;
  const gulfStrings = [
    "nationality",
    "passportNo",
    "maritalStatus",
    "currentLocationLabel",
    "availability",
    "willingToRelocate",
    "photoAsset",
  ];
  if (!gulfStrings.every((field) => typeof gulf[field] === "string" && gulf[field].length <= 500)) {
    return false;
  }
  return (
    Array.isArray(gulf.languages) &&
    gulf.languages.length <= 20 &&
    gulf.languages.every(
      (language) =>
        isRecord(language) &&
        typeof language.name === "string" &&
        language.name.length <= 80 &&
        typeof language.level === "string" &&
        language.level.length <= 80
    )
  );
}

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    return NextResponse.json(await getPersonalInformation(account.dataScope));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load personal information.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export async function PUT(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  let body: unknown;
  try {
    body = await req.json();
  } catch {
    return NextResponse.json({ error: "Request body must be valid JSON." }, { status: 400 });
  }
  let availableTrackIds: Set<string>;
  try {
    availableTrackIds = new Set((await listKnowledgeBaseTracks(account.dataScope)).map(({ id }) => id));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load Knowledge Base types.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
  if (!isPersonalInformationInput(body, availableTrackIds)) {
    return NextResponse.json({ error: "Complete the personal information fields with valid values." }, { status: 400 });
  }
  try {
    const saved = await savePersonalInformation(account.dataScope, body);
    return NextResponse.json(saved);
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not save personal information.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
