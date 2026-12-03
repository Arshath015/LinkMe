import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import type { FileKind } from "@/lib/store";
import type { GenerationRecord } from "@/lib/types";

const fileKinds: FileKind[] = ["resume.pdf", "resume.docx", "cover-letter.pdf", "cover-letter.docx"];

function generation(id: string): GenerationRecord {
  return {
    id,
    createdAt: new Date().toISOString(),
    jobTitle: "AI Engineer",
    company: "Example Corp",
    format: "domestic",
    domain: "default",
    jdRawText: "",
    additionalInfo: "",
    jdAnalysis: {
      jobTitle: "AI Engineer",
      company: "Example Corp",
      location: "",
      isRemote: false,
      region: "domestic",
      responsibilities: [],
      requiredSkills: [],
      preferredSkills: [],
      atsKeywords: [],
      seniorityLevel: "",
      summary: "",
    },
    resumeContent: {
      domain: "default",
      tagline: "",
      summary: "",
      selectedExperience: [],
      selectedProjectIds: [],
      selectedSkillCategories: [],
      includeCertifications: false,
      includePublications: false,
      includeLeadership: false,
      extraBullets: [],
    },
    resolvedResume: {
      format: "domestic",
      domain: "default",
      name: "Test Candidate",
      tagline: "",
      contact: { phone: "", email: "", linkedin: "", github: "", portfolio: "" },
      summary: "",
      experience: [],
      education: [],
      skills: [],
      projects: [],
      certifications: [],
      includePublications: false,
      includeLeadership: false,
    },
    hasCoverLetter: true,
    coverLetterParagraphs: [],
    atsScore: 0,
    missingKeywords: [],
  };
}

test("deleting a generation removes its files and only its account history entry", async (context) => {
  const originalBlobToken = process.env.BLOB_READ_WRITE_TOKEN;
  process.env.BLOB_READ_WRITE_TOKEN = "";
  const store = await import("@/lib/store");
  if (originalBlobToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
  else process.env.BLOB_READ_WRITE_TOKEN = originalBlobToken;

  const scope = randomUUID();
  const otherScope = randomUUID();
  context.after(async () => {
    await Promise.all([store.deleteUserData(scope), store.deleteUserData(otherScope)]);
  });

  const target = generation(randomUUID());
  const remaining = generation(randomUUID());
  await store.saveGeneration(target, scope);
  await store.saveGeneration(remaining, scope);
  for (const kind of fileKinds) {
    await store.saveFile(target.id, kind, Buffer.from(`target:${kind}`), scope);
  }
  const savedTarget = await store.getGeneration(target.id, scope);
  assert.ok(savedTarget);
  await store.saveGeneration({
    ...savedTarget,
    resolvedResume: { ...savedTarget.resolvedResume, summary: "Changed revision" },
  }, scope);
  await store.saveFile(remaining.id, "resume.pdf", Buffer.from("keep"), scope);

  assert.equal(await store.deleteGeneration(target.id, otherScope), false);
  assert.equal(await store.deleteGeneration(target.id, scope), true);
  assert.equal(await store.deleteGeneration(target.id, scope), false);
  assert.equal(await store.getGeneration(target.id, scope), null);
  assert.equal(await store.getGenerationVersion(target.id, 1, scope), null);
  assert.deepEqual((await store.listHistory(50, scope)).map((entry) => entry.id), [remaining.id]);
  for (const kind of fileKinds) {
    assert.equal(await store.getFile(target.id, kind, scope), null);
  }
  assert.equal((await store.getFile(remaining.id, "resume.pdf", scope))?.toString(), "keep");
});

test("generation edits archive immutable versions and restore without losing newer revisions", async (context) => {
  const originalBlobToken = process.env.BLOB_READ_WRITE_TOKEN;
  process.env.BLOB_READ_WRITE_TOKEN = "";
  const store = await import("@/lib/store");
  if (originalBlobToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
  else process.env.BLOB_READ_WRITE_TOKEN = originalBlobToken;

  const scope = randomUUID();
  const otherScope = randomUUID();
  context.after(async () => {
    await Promise.all([store.deleteUserData(scope), store.deleteUserData(otherScope)]);
  });

  const initial = generation(randomUUID());
  await store.saveGeneration(initial, scope);
  await store.saveFile(initial.id, "resume.pdf", Buffer.from("version one"), scope);
  const current = await store.getGeneration(initial.id, scope);
  assert.ok(current);
  const edited: GenerationRecord = {
    ...current,
    resolvedResume: { ...current.resolvedResume, summary: "Version two summary" },
  };
  await store.archiveGenerationVersion(current, scope);
  await store.saveFile(initial.id, "resume.pdf", Buffer.from("version two"), scope);
  await store.saveGeneration(edited, scope);

  const versions = await store.listGenerationVersions(initial.id, scope);
  assert.deepEqual(versions.map((version) => [version.versionNumber, version.current]), [[2, true], [1, false]]);
  assert.equal(
    (await store.getGenerationVersionFile(initial.id, 1, "resume.pdf", scope))?.toString(),
    "version one"
  );
  assert.equal(await store.getGenerationVersion(initial.id, 1, otherScope), null);

  const restored = await store.restoreGenerationVersion(initial.id, 1, scope);
  assert.equal(restored?.versionNumber, 3);
  assert.equal(restored?.resolvedResume.summary, "");
  assert.equal((await store.getFile(initial.id, "resume.pdf", scope))?.toString(), "version one");
  assert.deepEqual(
    (await store.listGenerationVersions(initial.id, scope)).map((version) => version.versionNumber),
    [3, 2, 1]
  );
  await store.saveGeneration(restored!, scope);
  assert.equal((await store.getGeneration(initial.id, scope))?.versionNumber, 3);
});

test("legacy generation records without version metadata start at version one", async (context) => {
  const originalBlobToken = process.env.BLOB_READ_WRITE_TOKEN;
  process.env.BLOB_READ_WRITE_TOKEN = "";
  const store = await import("@/lib/store");
  if (originalBlobToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
  else process.env.BLOB_READ_WRITE_TOKEN = originalBlobToken;

  const scope = randomUUID();
  context.after(() => store.deleteUserData(scope));

  const legacy = generation(randomUUID());
  await store.writeUserJson(scope, `history/${legacy.id}.json`, legacy);
  await store.saveFile(legacy.id, "resume.pdf", Buffer.from("legacy bytes"), scope);
  const updated = {
    ...legacy,
    resolvedResume: { ...legacy.resolvedResume, summary: "Updated legacy resume" },
  };
  await store.saveGeneration(updated, scope);

  assert.equal((await store.getGeneration(legacy.id, scope))?.versionNumber, 2);
  assert.equal(
    (await store.getGenerationVersionFile(legacy.id, 1, "resume.pdf", scope))?.toString(),
    "legacy bytes"
  );
});

test("restoring a resume version and a Knowledge Base version leaves the other history unchanged", async (context) => {
  const originalBlobToken = process.env.BLOB_READ_WRITE_TOKEN;
  process.env.BLOB_READ_WRITE_TOKEN = "";
  const store = await import("@/lib/store");
  const knowledgeBaseStore = await import("@/lib/knowledge-base");
  if (originalBlobToken === undefined) delete process.env.BLOB_READ_WRITE_TOKEN;
  else process.env.BLOB_READ_WRITE_TOKEN = originalBlobToken;

  const scope = randomUUID();
  context.after(() => store.deleteUserData(scope));

  await knowledgeBaseStore.updateKnowledgeBase(
    knowledgeBaseStore.createEmptyKnowledgeBase(),
    "core-ai",
    scope
  );
  const track = await knowledgeBaseStore.createKnowledgeBaseTrack(scope, "History Isolation");
  const initialKnowledgeBase = await knowledgeBaseStore.getKnowledgeBase(track.id, scope);
  await knowledgeBaseStore.updateKnowledgeBase(
    { ...initialKnowledgeBase, profile: { ...initialKnowledgeBase.profile, name: "KB revision two" } },
    track.id,
    scope
  );
  const knowledgeBaseVersions = await knowledgeBaseStore.listKnowledgeBaseVersions(track.id, scope);

  const initialResume = generation(randomUUID());
  await store.saveGeneration(initialResume, scope);
  await store.saveFile(initialResume.id, "resume.pdf", Buffer.from("resume version one"), scope);
  const currentResume = await store.getGeneration(initialResume.id, scope);
  assert.ok(currentResume);
  await store.saveGeneration({
    ...currentResume,
    resolvedResume: { ...currentResume.resolvedResume, summary: "Resume revision two" },
  }, scope);
  await store.saveFile(initialResume.id, "resume.pdf", Buffer.from("resume version two"), scope);

  const resumeVersions = await store.listGenerationVersions(initialResume.id, scope);
  assert.deepEqual(resumeVersions.map((version) => version.versionNumber), [2, 1]);

  const restoredKnowledgeBase = await knowledgeBaseStore.restoreKnowledgeBaseVersion(
    knowledgeBaseVersions[knowledgeBaseVersions.length - 1].id,
    track.id,
    scope
  );
  assert.ok(restoredKnowledgeBase);
  assert.equal((await store.getGeneration(initialResume.id, scope))?.resolvedResume.summary, "Resume revision two");
  assert.deepEqual(
    (await store.listGenerationVersions(initialResume.id, scope)).map((version) => version.versionNumber),
    [2, 1]
  );
  const knowledgeBaseVersionsAfterRestore = await knowledgeBaseStore.listKnowledgeBaseVersions(track.id, scope);
  assert.equal(knowledgeBaseVersionsAfterRestore.length, knowledgeBaseVersions.length + 1);
  assert.equal(knowledgeBaseVersionsAfterRestore[0].versionNumber, 3);

  const restoredResume = await store.restoreGenerationVersion(initialResume.id, 1, scope);
  assert.ok(restoredResume);
  assert.equal((await store.getFile(initialResume.id, "resume.pdf", scope))?.toString(), "resume version one");
  assert.deepEqual(
    (await knowledgeBaseStore.listKnowledgeBaseVersions(track.id, scope)).map((version) => version.id),
    knowledgeBaseVersionsAfterRestore.map((version) => version.id)
  );
  assert.equal(
    (await knowledgeBaseStore.getKnowledgeBase(track.id, scope)).profile.name,
    restoredKnowledgeBase.profile.name
  );
});
