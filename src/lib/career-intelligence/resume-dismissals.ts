import "server-only";
import { readUserJson, writeUserJson, type UserDataScope } from "@/lib/store";

const DISMISSED_RESUMES_KEY = "career-intelligence/dismissed-resume-versions.json";
const RESUME_KEY_PATTERN =
  /^([\da-f]{8}-[\da-f]{4}-[1-8][\da-f]{3}-[89ab][\da-f]{3}-[\da-f]{12}):([1-9]\d*)$/i;

export function isCareerResumeKey(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = RESUME_KEY_PATTERN.exec(value);
  return Boolean(match && Number.isSafeInteger(Number(match[2])));
}

function normalizeDismissedResumeIds(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return [...new Set(value.filter(isCareerResumeKey))];
}

export async function getDismissedResumeIds(scope: UserDataScope): Promise<string[]> {
  return normalizeDismissedResumeIds(
    await readUserJson<unknown>(scope, DISMISSED_RESUMES_KEY)
  );
}

export async function dismissResumeVersion(
  scope: UserDataScope,
  resumeId: string
): Promise<string[]> {
  if (!isCareerResumeKey(resumeId)) throw new Error("Invalid resume version key.");
  const dismissedResumeIds = await getDismissedResumeIds(scope);
  if (!dismissedResumeIds.includes(resumeId)) dismissedResumeIds.push(resumeId);
  await writeUserJson(scope, DISMISSED_RESUMES_KEY, dismissedResumeIds);
  return dismissedResumeIds;
}

export async function restoreDismissedResumeVersions(scope: UserDataScope): Promise<void> {
  await writeUserJson(scope, DISMISSED_RESUMES_KEY, []);
}
