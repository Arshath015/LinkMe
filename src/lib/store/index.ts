import "server-only";
import { del, list, put, get } from "@vercel/blob";
import { promises as fs } from "node:fs";
import path from "node:path";
import { env } from "@/lib/env.server";
import { retryTransientStoreOperation } from "@/lib/store/retry";
import type { GenerationRecord, HistorySummary } from "@/lib/types";

/**
 * Minimal persistence for generated resumes/cover letters: a JSON record per
 * generation, a small history index, and the rendered PDF/DOCX file bytes.
 *
 * Uses a private Vercel Blob store in production (set BLOB_READ_WRITE_TOKEN).
 * Falls back to a local .data/ directory when that token isn't set, so local
 * dev works without any cloud setup. Blobs are private (require the store's
 * token to read), and the app only ever reads them server-side - it never
 * exposes a blob URL to the client.
 */

export type FileKind = "resume.pdf" | "resume.docx" | "cover-letter.pdf" | "cover-letter.docx";
export type UserDataScope = "legacy" | string;
export interface GenerationVersionSnapshot {
  versionNumber: number;
  savedAt: string;
  record: GenerationRecord;
  availableFiles: FileKind[];
}
export interface GenerationVersionSummary {
  versionNumber: number;
  savedAt: string;
  jobTitle: string;
  company: string;
  format: GenerationRecord["format"];
  track: string;
  domain: string;
  atsScore: number;
  current: boolean;
}

const FILE_KINDS: FileKind[] = [
  "resume.pdf",
  "resume.docx",
  "cover-letter.pdf",
  "cover-letter.docx",
];

const useBlob = Boolean(env.blobToken);
const LOCAL_DIR = path.join(process.cwd(), ".data");

function scopedPath(scope: UserDataScope, relPath: string): string {
  if (
    !relPath ||
    relPath.startsWith("/") ||
    relPath.includes("\\") ||
    relPath.split("/").some((part) => part === "." || part === "..")
  ) {
    throw new Error("Invalid account storage path.");
  }
  if (scope === "legacy") return relPath;
  if (!/^[\da-f-]{36}$/i.test(scope)) throw new Error("Invalid account data scope.");
  return `users/${scope}/${relPath}`;
}

function contentType(kind: FileKind): string {
  if (kind.endsWith(".pdf")) return "application/pdf";
  return "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
}

export async function deleteUserData(scope: UserDataScope): Promise<void> {
  if (scope === "legacy" || !/^[\da-f-]{36}$/i.test(scope)) {
    throw new Error("The shared legacy workspace cannot be deleted from this account.");
  }

  const prefix = `users/${scope}/`;
  if (useBlob) {
    let cursor: string | undefined;
    do {
      const result = await retryTransientStoreOperation(() =>
        list({ prefix, limit: 1000, cursor, token: env.blobToken })
      );
      if (result.blobs.length > 0) {
        await retryTransientStoreOperation(() =>
          del(result.blobs.map((blob) => blob.pathname), { token: env.blobToken })
        );
      }
      cursor = result.hasMore ? result.cursor : undefined;
    } while (cursor);
    return;
  }

  await fs.rm(path.join(LOCAL_DIR, prefix), { recursive: true, force: true });
}

export async function deleteStoredFile(relPath: string): Promise<void> {
  if (useBlob) {
    await retryTransientStoreOperation(() => del(relPath, { token: env.blobToken }));
    return;
  }
  await fs.rm(path.join(LOCAL_DIR, relPath), { force: true });
}

async function localRead(relPath: string): Promise<Buffer | null> {
  try {
    return await fs.readFile(path.join(LOCAL_DIR, relPath));
  } catch {
    return null;
  }
}

async function localWrite(relPath: string, data: Buffer | string): Promise<void> {
  const full = path.join(LOCAL_DIR, relPath);
  await fs.mkdir(path.dirname(full), { recursive: true });
  await fs.writeFile(full, data);
}

async function blobRead(pathname: string, useCache = true): Promise<Buffer | null> {
  return retryTransientStoreOperation(async () => {
    const result = await get(pathname, { access: "private", token: env.blobToken, useCache });
    if (!result?.stream) return null;
    const arrayBuffer = await new Response(result.stream).arrayBuffer();
    return Buffer.from(arrayBuffer);
  });
}

async function blobReadJson<T>(pathname: string): Promise<T | null> {
  const buf = await blobRead(pathname, false);
  return buf ? (JSON.parse(buf.toString("utf8")) as T) : null;
}

async function getIndex(scope: UserDataScope): Promise<HistorySummary[]> {
  const indexPath = scopedPath(scope, "history/index.json");
  if (useBlob) {
    return (await blobReadJson<HistorySummary[]>(indexPath)) ?? [];
  }
  const buf = await localRead(indexPath);
  return buf ? (JSON.parse(buf.toString("utf8")) as HistorySummary[]) : [];
}

async function putIndex(index: HistorySummary[], scope: UserDataScope): Promise<void> {
  const json = JSON.stringify(index);
  const indexPath = scopedPath(scope, "history/index.json");
  if (useBlob) {
    await retryTransientStoreOperation(() => put(indexPath, json, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      token: env.blobToken,
    }));
    return;
  }
  await localWrite(indexPath, json);
}

export async function saveGeneration(
  record: GenerationRecord,
  scope: UserDataScope = "legacy"
): Promise<GenerationRecord> {
  const existing = await getGeneration(record.id, scope);
  const changed = Boolean(existing && generationContentChanged(existing, record));
  if (existing && changed) await archiveGenerationVersion(existing, scope);
  const now = new Date().toISOString();
  const savedRecord: GenerationRecord = existing
    ? {
        ...record,
        versionNumber: (existing.versionNumber ?? 1) + (changed ? 1 : 0),
        updatedAt: changed ? now : (existing.updatedAt ?? existing.createdAt),
      }
    : {
        ...record,
        versionNumber: record.versionNumber ?? 1,
        updatedAt: record.updatedAt ?? record.createdAt,
      };
  const json = JSON.stringify(savedRecord);
  const recordPath = scopedPath(scope, `history/${savedRecord.id}.json`);
  if (useBlob) {
    await retryTransientStoreOperation(() => put(recordPath, json, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      token: env.blobToken,
    }));
  } else {
    await localWrite(recordPath, json);
  }

  const index = await getIndex(scope);
  const summary: HistorySummary = {
    id: savedRecord.id,
    createdAt: savedRecord.createdAt,
    jobTitle: savedRecord.jobTitle,
    company: savedRecord.company,
    format: savedRecord.format,
    track: savedRecord.track ?? savedRecord.resolvedResume.track ?? "core-ai",
    domain: savedRecord.domain,
    atsScore: savedRecord.atsScore,
    versionNumber: savedRecord.versionNumber,
  };
  const next = [summary, ...index.filter((h) => h.id !== savedRecord.id)];
  await putIndex(next, scope);
  return savedRecord;
}

export function generationContentChanged(previous: GenerationRecord, next: GenerationRecord): boolean {
  function content(record: GenerationRecord): string {
    const copy = JSON.parse(JSON.stringify(record)) as Record<string, unknown>;
    delete copy.versionNumber;
    delete copy.updatedAt;
    delete copy.resumeDocumentVersion;
    const removeSourceMetadata = (value: unknown): void => {
      if (Array.isArray(value)) {
        value.forEach(removeSourceMetadata);
      } else if (typeof value === "object" && value !== null) {
        const object = value as Record<string, unknown>;
        delete object.sourceExperienceId;
        delete object.sourceBulletIds;
        delete object.sourceProjectId;
        delete object.sourceCategory;
        Object.values(object).forEach(removeSourceMetadata);
      }
    };
    removeSourceMetadata(copy);
    return JSON.stringify(copy);
  }
  return content(previous) !== content(next);
}

export async function archiveGenerationVersion(
  record: GenerationRecord,
  scope: UserDataScope
): Promise<void> {
  const versionNumber = record.versionNumber ?? 1;
  const versionPath = `history/${record.id}/versions/${versionNumber}.json`;
  const savedAt = record.updatedAt ?? record.createdAt;
  const currentSnapshot = await readUserJson<GenerationVersionSnapshot>(scope, versionPath);
  if (currentSnapshot && generationContentChanged(currentSnapshot.record, record)) {
    throw new Error("The existing resume version does not match the revision being archived.");
  }
  const snapshot: GenerationVersionSnapshot = currentSnapshot ?? {
    versionNumber,
    savedAt,
    record: { ...record, versionNumber },
    availableFiles: [],
  };
  if (!currentSnapshot) {
    try {
      await createUserJsonIfAbsent(scope, versionPath, snapshot);
    } catch (error) {
      const racedSnapshot = await readUserJson<GenerationVersionSnapshot>(scope, versionPath);
      if (!racedSnapshot) throw error;
      if (generationContentChanged(racedSnapshot.record, snapshot.record)) {
        throw new Error("Could not preserve this resume revision without overwriting an existing version.");
      }
    }
  }

  const availableFiles = new Set(snapshot.availableFiles);
  for (const kind of FILE_KINDS) {
    if (availableFiles.has(kind)) continue;
    const currentBytes = await getFile(record.id, kind, scope);
    if (!currentBytes) continue;
    const versionFilePath = `history/${record.id}/versions/${versionNumber}/${kind}`;
    if (!(await readUserFile(scope, versionFilePath))) {
      await writeUserFile(scope, versionFilePath, currentBytes, contentType(kind));
    }
    availableFiles.add(kind);
  }

  if (availableFiles.size !== snapshot.availableFiles.length) {
    await writeUserJson(scope, versionPath, { ...snapshot, availableFiles: [...availableFiles] });
  }
  const indexPath = `history/${record.id}/versions/index.json`;
  const index = (await readUserJson<number[]>(scope, indexPath)) ?? [];
  if (!index.includes(versionNumber)) {
    await writeUserJson(scope, indexPath, [...index, versionNumber].sort((a, b) => a - b));
  }
}

export async function getGeneration(id: string, scope: UserDataScope = "legacy"): Promise<GenerationRecord | null> {
  const recordPath = scopedPath(scope, `history/${id}.json`);
  if (useBlob) {
    return blobReadJson<GenerationRecord>(recordPath);
  }
  const buf = await localRead(recordPath);
  return buf ? (JSON.parse(buf.toString("utf8")) as GenerationRecord) : null;
}

export async function deleteGeneration(id: string, scope: UserDataScope = "legacy"): Promise<boolean> {
  const [record, index] = await Promise.all([getGeneration(id, scope), getIndex(scope)]);
  if (!record && !index.some((entry) => entry.id === id)) return false;

  const paths = [
    ...(["resume.pdf", "resume.docx", "cover-letter.pdf", "cover-letter.docx"] as const).map((kind) =>
      scopedPath(scope, `files/${id}/${kind}`)
    ),
    scopedPath(scope, `history/${id}.json`),
  ];

  if (useBlob) {
    let cursor: string | undefined;
    do {
      const result = await retryTransientStoreOperation(() => list({
        prefix: scopedPath(scope, `history/${id}/`),
        limit: 1000,
        cursor,
        token: env.blobToken,
      }));
      paths.push(...result.blobs.map((blob) => blob.pathname));
      cursor = result.hasMore ? result.cursor : undefined;
    } while (cursor);
    await retryTransientStoreOperation(() => del(paths, { token: env.blobToken }));
  } else {
    await Promise.all([
      ...paths.map((filePath) => fs.rm(path.join(LOCAL_DIR, filePath), { force: true })),
      fs.rm(path.join(LOCAL_DIR, scopedPath(scope, `history/${id}`)), { recursive: true, force: true }),
    ]);
  }

  await putIndex(index.filter((entry) => entry.id !== id), scope);
  return true;
}

export async function listHistory(limit = 50, scope: UserDataScope = "legacy"): Promise<HistorySummary[]> {
  const index = await getIndex(scope);
  return index.slice(0, limit);
}

export async function saveFile(
  id: string,
  kind: FileKind,
  data: Buffer,
  scope: UserDataScope = "legacy"
): Promise<void> {
  const filePath = scopedPath(scope, `files/${id}/${kind}`);
  if (useBlob) {
    await retryTransientStoreOperation(() => put(filePath, data, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: contentType(kind),
      token: env.blobToken,
    }));
    return;
  }
  await localWrite(filePath, data);
}

export async function getFile(
  id: string,
  kind: FileKind,
  scope: UserDataScope = "legacy"
): Promise<Buffer | null> {
  const record = await getGeneration(id, scope);
  if (record) {
    const versionNumber = record.versionNumber ?? 1;
    const snapshot = await readUserJson<GenerationVersionSnapshot>(
      scope,
      `history/${id}/versions/${versionNumber}.json`
    );
    if (snapshot?.availableFiles.includes(kind)) {
      return readUserFile(
        scope,
        `history/${id}/versions/${versionNumber}/${kind}`
      );
    }
  }
  const filePath = scopedPath(scope, `files/${id}/${kind}`);
  if (useBlob) {
    return blobRead(filePath, false);
  }
  return localRead(filePath);
}

export async function listGenerationVersions(
  id: string,
  scope: UserDataScope = "legacy"
): Promise<GenerationVersionSummary[]> {
  const current = await getGeneration(id, scope);
  if (!current) return [];
  const index = (await readUserJson<number[]>(scope, `history/${id}/versions/index.json`)) ?? [];
  const archived = await Promise.all(
    index.map((versionNumber) =>
      readUserJson<GenerationVersionSnapshot>(scope, `history/${id}/versions/${versionNumber}.json`)
    )
  );
  const summaries = archived.flatMap((snapshot) =>
    snapshot ? [versionSummary(snapshot.record, snapshot.savedAt, false)] : []
  );
  summaries.push(versionSummary(current, current.updatedAt ?? current.createdAt, true));
  return summaries.sort((a, b) => b.versionNumber - a.versionNumber);
}

function versionSummary(
  record: GenerationRecord,
  savedAt: string,
  current: boolean
): GenerationVersionSummary {
  return {
    versionNumber: record.versionNumber ?? 1,
    savedAt,
    jobTitle: record.jobTitle,
    company: record.company,
    format: record.format,
    track: record.track ?? record.resolvedResume.track ?? "core-ai",
    domain: record.domain,
    atsScore: record.atsScore,
    current,
  };
}

export async function getGenerationVersion(
  id: string,
  versionNumber: number,
  scope: UserDataScope = "legacy"
): Promise<GenerationVersionSnapshot | null> {
  const current = await getGeneration(id, scope);
  if (!current) return null;
  if ((current.versionNumber ?? 1) === versionNumber) {
    const availableFiles: FileKind[] = [];
    for (const kind of FILE_KINDS) {
      if (await getFile(id, kind, scope)) availableFiles.push(kind);
    }
    return {
      versionNumber,
      savedAt: current.updatedAt ?? current.createdAt,
      record: current,
      availableFiles,
    };
  }
  return readUserJson<GenerationVersionSnapshot>(
    scope,
    `history/${id}/versions/${versionNumber}.json`
  );
}

export async function getGenerationVersionFile(
  id: string,
  versionNumber: number,
  kind: FileKind,
  scope: UserDataScope = "legacy"
): Promise<Buffer | null> {
  const current = await getGeneration(id, scope);
  if (!current) return null;
  if ((current.versionNumber ?? 1) === versionNumber) return getFile(id, kind, scope);
  return readUserFile(scope, `history/${id}/versions/${versionNumber}/${kind}`);
}

export async function restoreGenerationVersion(
  id: string,
  versionNumber: number,
  scope: UserDataScope = "legacy"
): Promise<GenerationRecord | null> {
  const current = await getGeneration(id, scope);
  if (!current) return null;
  const snapshot = await getGenerationVersion(id, versionNumber, scope);
  if (!snapshot) return null;
  if (!snapshot.availableFiles.includes("resume.pdf")) {
    throw new Error("The selected resume version is missing its PDF and cannot be restored.");
  }
  await archiveGenerationVersion(current, scope);
  for (const kind of FILE_KINDS) {
    if (snapshot.availableFiles.includes(kind)) {
      const data = await getGenerationVersionFile(id, versionNumber, kind, scope);
      if (!data) throw new Error(`The selected resume version is missing ${kind}.`);
      await saveFile(id, kind, data, scope);
    } else {
      await deleteUserFile(scope, `files/${id}/${kind}`);
    }
  }
  const restored = {
    ...snapshot.record,
    id,
    versionNumber: current.versionNumber ?? 1,
  };
  await saveGeneration(restored, scope);
  return getGeneration(id, scope);
}

/**
 * Generic small-JSON read/write under an arbitrary key, reusing the same
 * blob-or-local backing as everything else in this module. Vercel runs each
 * API route as its own isolated serverless function - in-memory state in one
 * route is invisible to another - so anything that needs to be shared across
 * routes (not just across requests to the same route) has to go through here
 * rather than a module-level variable.
 */
export async function readJson<T>(key: string): Promise<T | null> {
  if (useBlob) return blobReadJson<T>(key);
  const buf = await localRead(key);
  return buf ? (JSON.parse(buf.toString("utf8")) as T) : null;
}

export async function writeJson<T>(key: string, value: T): Promise<void> {
  const json = JSON.stringify(value);
  if (useBlob) {
    await retryTransientStoreOperation(() => put(key, json, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: "application/json",
      token: env.blobToken,
    }));
    return;
  }
  await localWrite(key, json);
}

export async function readUserJson<T>(scope: UserDataScope, key: string): Promise<T | null> {
  return readJson<T>(scopedPath(scope, key));
}

export async function writeUserJson<T>(scope: UserDataScope, key: string, value: T): Promise<void> {
  await writeJson(scopedPath(scope, key), value);
}

export async function createUserJsonIfAbsent<T>(
  scope: UserDataScope,
  key: string,
  value: T
): Promise<void> {
  await createJsonIfAbsent(scopedPath(scope, key), value);
}

export async function readUserFile(scope: UserDataScope, key: string): Promise<Buffer | null> {
  const filePath = scopedPath(scope, key);
  if (useBlob) return blobRead(filePath, false);
  return localRead(filePath);
}

export async function writeUserFile(
  scope: UserDataScope,
  key: string,
  data: Buffer,
  mimeType: string
): Promise<void> {
  const filePath = scopedPath(scope, key);
  if (useBlob) {
    await retryTransientStoreOperation(() => put(filePath, data, {
      access: "private",
      addRandomSuffix: false,
      allowOverwrite: true,
      contentType: mimeType,
      token: env.blobToken,
    }));
    return;
  }
  await localWrite(filePath, data);
}

export async function deleteUserFile(scope: UserDataScope, key: string): Promise<void> {
  const filePath = scopedPath(scope, key);
  if (useBlob) {
    await retryTransientStoreOperation(() => del(filePath, { token: env.blobToken }));
    return;
  }
  await fs.rm(path.join(LOCAL_DIR, filePath), { force: true });
}

export async function createJsonIfAbsent<T>(key: string, value: T): Promise<void> {
  const json = JSON.stringify(value);
  if (useBlob) {
    try {
      await retryTransientStoreOperation(() => put(key, json, {
        access: "private",
        addRandomSuffix: false,
        allowOverwrite: false,
        contentType: "application/json",
        token: env.blobToken,
      }));
    } catch (error) {
      let existing: Buffer | null;
      try {
        existing = await blobRead(key, false);
      } catch {
        throw error;
      }
      if (!existing || existing.toString("utf8") !== json) throw error;
    }
    return;
  }
  const fullPath = path.join(LOCAL_DIR, key);
  await fs.mkdir(path.dirname(fullPath), { recursive: true });
  await fs.writeFile(fullPath, json, { flag: "wx" });
}
