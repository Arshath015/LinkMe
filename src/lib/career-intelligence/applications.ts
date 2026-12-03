import "server-only";
import { randomUUID } from "node:crypto";
import {
  readUserJson,
  writeUserJson,
  type GenerationVersionSnapshot,
  type UserDataScope,
} from "@/lib/store";
import { normalizeResolvedResume } from "@/lib/resume/normalize";
import {
  APPLICATION_STATUSES,
  CAREER_EVENT_TYPES,
  type ApplicationStatus,
  type CareerApplication,
  type CareerApplicationEvent,
  type CareerEventType,
  type CreateApplicationInput,
  type CreateCareerEventInput,
  type SubmittedResumeSnapshot,
  type UpdateApplicationInput,
} from "./types";

const APPLICATIONS_PATH = "career-intelligence/applications.json";
const UUID_PATTERN = /^[\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}$/i;
const MAX_JOB_DESCRIPTION_LENGTH = 50_000;

export class CareerApplicationValidationError extends Error {}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function requiredText(value: unknown, field: string, maxLength: number): string {
  if (typeof value !== "string") throw new CareerApplicationValidationError(`${field} is required.`);
  const clean = value.trim();
  if (!clean || clean.length > maxLength) {
    throw new CareerApplicationValidationError(`${field} must be 1–${maxLength} characters.`);
  }
  return clean;
}

function optionalText(value: unknown, field: string, maxLength: number): string {
  if (value === undefined || value === null) return "";
  if (typeof value !== "string" || value.length > maxLength) {
    throw new CareerApplicationValidationError(`${field} must be at most ${maxLength} characters.`);
  }
  return value.trim();
}

function requiredDate(value: unknown, field: string): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new CareerApplicationValidationError(`${field} must be a valid date.`);
  }
  const date = new Date(`${value}T00:00:00.000Z`);
  if (Number.isNaN(date.getTime()) || date.toISOString().slice(0, 10) !== value) {
    throw new CareerApplicationValidationError(`${field} must be a valid date.`);
  }
  return value;
}

function normalizeTimestamp(value: unknown, field: string, fallback: string): string {
  if (value === undefined || value === "") return fallback;
  if (typeof value !== "string") throw new CareerApplicationValidationError(`${field} must be a date.`);
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) throw new CareerApplicationValidationError(`${field} must be a date.`);
  return date.toISOString();
}

function applicationUrl(value: unknown): string {
  const url = optionalText(value, "Application URL", 2_000);
  if (!url) return "";
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new CareerApplicationValidationError("Application URL must be a valid HTTP or HTTPS link.");
  }
  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new CareerApplicationValidationError("Application URL must be a valid HTTP or HTTPS link.");
  }
  return parsed.toString();
}

function validStatus(value: unknown): ApplicationStatus {
  if (typeof value !== "string" || !APPLICATION_STATUSES.includes(value as ApplicationStatus)) {
    throw new CareerApplicationValidationError("Choose a valid application status.");
  }
  return value as ApplicationStatus;
}

function validEventType(value: unknown): Exclude<CareerEventType, "status-change"> {
  if (
    typeof value !== "string" ||
    !CAREER_EVENT_TYPES.includes(value as CareerEventType) ||
    value === "status-change"
  ) {
    throw new CareerApplicationValidationError("Choose a valid event type.");
  }
  return value as Exclude<CareerEventType, "status-change">;
}

function event(
  type: CareerEventType,
  title: string,
  occurredAt: string,
  details = "",
  statusFrom?: ApplicationStatus | null,
  statusTo?: ApplicationStatus
): CareerApplicationEvent {
  return {
    id: randomUUID(),
    type,
    title,
    occurredAt,
    details,
    ...(statusFrom !== undefined ? { statusFrom } : {}),
    ...(statusTo ? { statusTo } : {}),
  };
}

function snapshotFromVersion(snapshot: GenerationVersionSnapshot): SubmittedResumeSnapshot {
  const record = snapshot.record;
  const resolvedResume = normalizeResolvedResume(record.resolvedResume, {
    format: record.format,
    track: record.track ?? record.resolvedResume.track ?? "core-ai",
    domain: record.domain,
    tagline: record.resumeContent?.tagline,
    summary: record.resumeContent?.summary,
  });
  return {
    generationId: record.id,
    versionNumber: snapshot.versionNumber,
    savedAt: snapshot.savedAt,
    atsScore: record.atsScore,
    format: record.format,
    track: record.track ?? record.resolvedResume.track ?? "core-ai",
    domain: record.domain,
    jobTitle: record.jobTitle,
    company: record.company,
    jobDescription: record.jdRawText,
    jdAnalysis: structuredClone(record.jdAnalysis),
    resumeContent: {
      summary: resolvedResume.summary,
      experience: structuredClone(resolvedResume.experience),
      education: structuredClone(resolvedResume.education),
      skills: structuredClone(resolvedResume.skills),
      projects: structuredClone(resolvedResume.projects),
      certifications: structuredClone(resolvedResume.certifications),
    },
  };
}

async function readApplications(scope: UserDataScope): Promise<CareerApplication[]> {
  const applications = await readUserJson<unknown>(scope, APPLICATIONS_PATH);
  if (applications === null) return [];
  if (
    !Array.isArray(applications) ||
    !applications.every((application) => isRecord(application) && typeof application.id === "string")
  ) {
    throw new Error("Career application storage is invalid.");
  }
  return applications as CareerApplication[];
}

async function writeApplications(
  scope: UserDataScope,
  applications: CareerApplication[]
): Promise<void> {
  await writeUserJson(scope, APPLICATIONS_PATH, applications);
}

export async function listApplications(scope: UserDataScope): Promise<CareerApplication[]> {
  return (await readApplications(scope)).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

export async function getApplication(
  id: string,
  scope: UserDataScope
): Promise<CareerApplication | null> {
  return (await readApplications(scope)).find((application) => application.id === id) ?? null;
}

export async function createApplication(
  value: unknown,
  version: GenerationVersionSnapshot,
  scope: UserDataScope
): Promise<CareerApplication> {
  if (!isRecord(value)) throw new CareerApplicationValidationError("Application details are required.");
  const input = value as unknown as CreateApplicationInput;
  const generationId = requiredText(input.generationId, "Resume", 64);
  if (!UUID_PATTERN.test(generationId)) throw new CareerApplicationValidationError("Choose a valid saved resume.");
  if (!Number.isSafeInteger(input.versionNumber) || input.versionNumber < 1) {
    throw new CareerApplicationValidationError("Choose a valid resume version.");
  }
  if (
    version.record.id !== generationId ||
    version.versionNumber !== input.versionNumber
  ) {
    throw new CareerApplicationValidationError("The selected resume version could not be verified.");
  }

  const company = requiredText(input.company, "Company", 160);
  const jobTitle = requiredText(input.jobTitle, "Job title", 160);
  const applicationDate = requiredDate(input.applicationDate, "Application date");
  const status = input.status === undefined ? "Saved" : validStatus(input.status);
  const createdAt = new Date().toISOString();
  const jobDescription = optionalText(input.jobDescription, "Job description", MAX_JOB_DESCRIPTION_LENGTH) ||
    version.record.jdRawText;
  const submittedResume = snapshotFromVersion(version);
  const initialEventDate = status === "Applied"
    ? new Date(`${applicationDate}T12:00:00.000Z`).toISOString()
    : createdAt;
  const application: CareerApplication = {
    id: randomUUID(),
    company,
    jobTitle,
    jobDescription,
    applicationDate,
    source: optionalText(input.source, "Job source", 120),
    applicationUrl: applicationUrl(input.applicationUrl),
    status,
    notes: optionalText(input.notes, "Notes", 10_000),
    submittedResume,
    events: [
      event("status-change", `Status set to ${status}`, initialEventDate, "", null, status),
    ],
    createdAt,
    updatedAt: createdAt,
  };
  const applications = await readApplications(scope);
  await writeApplications(scope, [application, ...applications]);
  return application;
}

export async function updateApplication(
  id: string,
  value: unknown,
  scope: UserDataScope
): Promise<CareerApplication | null> {
  if (!isRecord(value)) throw new CareerApplicationValidationError("Application updates are required.");
  const input = value as UpdateApplicationInput;
  const applications = await readApplications(scope);
  const index = applications.findIndex((application) => application.id === id);
  if (index < 0) return null;

  const current = applications[index];
  const updated: CareerApplication = { ...current };
  if ("company" in input) updated.company = requiredText(input.company, "Company", 160);
  if ("jobTitle" in input) updated.jobTitle = requiredText(input.jobTitle, "Job title", 160);
  if ("jobDescription" in input) {
    updated.jobDescription = optionalText(input.jobDescription, "Job description", MAX_JOB_DESCRIPTION_LENGTH);
  }
  if ("applicationDate" in input) updated.applicationDate = requiredDate(input.applicationDate, "Application date");
  if ("source" in input) updated.source = optionalText(input.source, "Job source", 120);
  if ("applicationUrl" in input) updated.applicationUrl = applicationUrl(input.applicationUrl);
  if ("notes" in input) updated.notes = optionalText(input.notes, "Notes", 10_000);

  if ("status" in input) {
    const nextStatus = validStatus(input.status);
    if (nextStatus !== current.status) {
      const occurredAt = normalizeTimestamp(input.statusOccurredAt, "Status date", new Date().toISOString());
      updated.status = nextStatus;
      updated.events = [
        ...current.events,
        event(
          "status-change",
          `Status changed from ${current.status} to ${nextStatus}`,
          occurredAt,
          "",
          current.status,
          nextStatus
        ),
      ];
    }
  }

  updated.updatedAt = new Date().toISOString();
  applications[index] = updated;
  await writeApplications(scope, applications);
  return updated;
}

const EVENT_STATUS: Partial<Record<Exclude<CareerEventType, "status-change">, ApplicationStatus>> = {
  assessment: "Assessment",
  interview: "Interview",
  offer: "Offer",
  rejection: "Rejected",
  withdrawal: "Withdrawn",
};

export async function addApplicationEvent(
  id: string,
  value: unknown,
  scope: UserDataScope
): Promise<CareerApplication | null> {
  if (!isRecord(value)) throw new CareerApplicationValidationError("Event details are required.");
  const input = value as unknown as CreateCareerEventInput;
  const applications = await readApplications(scope);
  const index = applications.findIndex((application) => application.id === id);
  if (index < 0) return null;

  const current = applications[index];
  const occurredAt = normalizeTimestamp(input.occurredAt, "Event date", new Date().toISOString());
  const type = validEventType(input.type);
  const nextStatus = EVENT_STATUS[type];
  const applicationEvent = event(
    type,
    requiredText(input.title, "Event title", 120),
    occurredAt,
    optionalText(input.details, "Event details", 2_000),
    nextStatus && nextStatus !== current.status ? current.status : undefined,
    nextStatus
  );
  const updated: CareerApplication = {
    ...current,
    ...(nextStatus ? { status: nextStatus } : {}),
    events: [...current.events, applicationEvent].sort((a, b) =>
      a.occurredAt.localeCompare(b.occurredAt)
    ),
    updatedAt: new Date().toISOString(),
  };
  applications[index] = updated;
  await writeApplications(scope, applications);
  return updated;
}

export async function deleteApplication(
  id: string,
  scope: UserDataScope
): Promise<boolean> {
  const applications = await readApplications(scope);
  const remaining = applications.filter((application) => application.id !== id);
  if (remaining.length === applications.length) return false;
  await writeApplications(scope, remaining);
  return true;
}
