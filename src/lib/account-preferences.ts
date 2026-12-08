import "server-only";
import { readUserJson, writeUserJson, type UserDataScope } from "@/lib/store";
import type { JDAnalysis } from "@/lib/types";

const PREFERENCES_KEY = "account/preferences.json";

export interface AccountPreferences {
  autoIncludeTransferableSkills: boolean;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

export function normalizeAccountPreferences(value: unknown): AccountPreferences {
  if (value === null) return { autoIncludeTransferableSkills: false };
  if (!isRecord(value)) throw new Error("The saved account preferences are invalid.");
  if (
    value.autoIncludeTransferableSkills !== undefined &&
    typeof value.autoIncludeTransferableSkills !== "boolean"
  ) {
    throw new Error("The saved account preferences are invalid.");
  }
  return {
    autoIncludeTransferableSkills: value.autoIncludeTransferableSkills === true,
  };
}

export async function getAccountPreferences(scope: UserDataScope): Promise<AccountPreferences> {
  return normalizeAccountPreferences(await readUserJson<unknown>(scope, PREFERENCES_KEY));
}

export async function setAutoIncludeTransferableSkills(
  scope: UserDataScope,
  enabled: boolean
): Promise<AccountPreferences> {
  const current = await getAccountPreferences(scope);
  const next = { ...current, autoIncludeTransferableSkills: enabled };
  await writeUserJson(scope, PREFERENCES_KEY, next);
  return next;
}

export function applyAccountSkillPreference(
  analysis: JDAnalysis,
  enabled: boolean
): JDAnalysis {
  return enabled ? analysis : { ...analysis, autoIncludedSkills: [] };
}
