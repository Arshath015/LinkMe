import { NextRequest, NextResponse } from "next/server";
import { getKnowledgeBase, hasKnowledgeBaseTrack, updateKnowledgeBase } from "@/lib/knowledge-base";
import { isResumeTrack } from "@/lib/knowledge-base/types";
import type { KnowledgeBase, ResumeTrack } from "@/lib/knowledge-base/types";
import { getAuthenticatedAccount } from "@/lib/session";

const CUSTOM_FIELD_TYPES = new Set(["text", "textarea", "year", "date", "url"]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isValidCustomSections(value: unknown): boolean {
  if (value === undefined) return true;
  if (!Array.isArray(value)) return false;
  const sectionIds = new Set<string>();
  return value.every((section) => {
    if (
      !isRecord(section) ||
      typeof section.id !== "string" ||
      !section.id ||
      sectionIds.has(section.id) ||
      typeof section.title !== "string" ||
      !section.title.trim() ||
      section.title.length > 80 ||
      typeof section.description !== "string" ||
      section.description.length > 1200 ||
      (section.includeInResume !== undefined && typeof section.includeInResume !== "boolean") ||
      !Array.isArray(section.fields) ||
      section.fields.length < 2 ||
      section.fields.length > 8 ||
      !Array.isArray(section.entries)
    ) {
      return false;
    }
    sectionIds.add(section.id);
    const fieldIds = new Set<string>();
    const fieldsValid = section.fields.every((field) => {
      if (
        !isRecord(field) ||
        typeof field.id !== "string" ||
        !field.id ||
        fieldIds.has(field.id) ||
        typeof field.label !== "string" ||
        !field.label.trim() ||
        field.label.length > 70 ||
        typeof field.type !== "string" ||
        !CUSTOM_FIELD_TYPES.has(field.type) ||
        typeof field.placeholder !== "string" ||
        field.placeholder.length > 100 ||
        typeof field.helpText !== "string" ||
        field.helpText.length > 180 ||
        typeof field.required !== "boolean"
      ) {
        return false;
      }
      fieldIds.add(field.id);
      return true;
    });
    if (!fieldsValid) return false;

    const entryIds = new Set<string>();
    return section.entries.every((entry) => {
      if (
        !isRecord(entry) ||
        typeof entry.id !== "string" ||
        !entry.id ||
        entryIds.has(entry.id) ||
        !isRecord(entry.values)
      ) {
        return false;
      }
      entryIds.add(entry.id);
      return Object.entries(entry.values).every(
        ([fieldId, fieldValue]) => fieldIds.has(fieldId) && typeof fieldValue === "string"
      );
    });
  });
}

function requestedTrack(value: string | null): ResumeTrack | null {
  if (value === null) return "core-ai";
  return isResumeTrack(value) ? value : null;
}

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const track = requestedTrack(req.nextUrl.searchParams.get("track"));
  if (!track) return NextResponse.json({ error: "Invalid resume type." }, { status: 400 });
  if (!(await hasKnowledgeBaseTrack(account.dataScope, track))) {
    return NextResponse.json({ error: "That Knowledge Base type is not available for this account." }, { status: 404 });
  }
  const kb = await getKnowledgeBase(track, account.dataScope);
  return NextResponse.json(kb);
}

export async function PUT(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    const track = requestedTrack(req.nextUrl.searchParams.get("track"));
    if (!track) return NextResponse.json({ error: "Invalid resume type." }, { status: 400 });
    if (!(await hasKnowledgeBaseTrack(account.dataScope, track))) {
      return NextResponse.json({ error: "That Knowledge Base type is not available for this account." }, { status: 404 });
    }
    const kb = (await req.json()) as KnowledgeBase;
    if (
      !kb ||
      !Array.isArray(kb.experience) ||
      !Array.isArray(kb.projects) ||
      !isValidCustomSections(kb.customSections)
    ) {
      return NextResponse.json({ error: "Invalid knowledge base payload." }, { status: 400 });
    }
    await updateKnowledgeBase(kb, track, account.dataScope);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const message = err instanceof Error ? err.message : "Could not save knowledge base.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
