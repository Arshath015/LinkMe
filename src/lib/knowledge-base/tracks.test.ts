import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { rm } from "node:fs/promises";
import path from "node:path";
import { test } from "node:test";
import {
  createEmptyKnowledgeBase,
  createKnowledgeBaseTrack,
  getKnowledgeBase,
  hasKnowledgeBaseTrack,
  getKnowledgeBaseVersion,
  getPersonalInformation,
  getProfilePhoto,
  listKnowledgeBaseVersions,
  listKnowledgeBaseTracks,
  restoreKnowledgeBaseVersion,
  savePersonalInformation,
  savePersonalPhoto,
  updateKnowledgeBase,
} from "@/lib/knowledge-base";

test("custom Knowledge Base types are listed per account and can copy an existing type", async () => {
  const ownerScope = randomUUID();
  const otherScope = randomUUID();
  const ownerDataPath = path.join(process.cwd(), ".data", "users", ownerScope);
  const otherDataPath = path.join(process.cwd(), ".data", "users", otherScope);

  try {
    const seed = createEmptyKnowledgeBase("Candidate", "candidate@example.com");
    seed.skills.push({ category: "Data", domains: ["data-engineering"], items: ["SQL"] });
    await updateKnowledgeBase(seed, "core-ai", ownerScope);

    const created = await createKnowledgeBaseTrack(ownerScope, "Data Science", "core-ai");
    const ownerTracks = await listKnowledgeBaseTracks(ownerScope);
    const otherTracks = await listKnowledgeBaseTracks(otherScope);
    const copied = await getKnowledgeBase(created.id, ownerScope);

    assert.equal(created.id, "data-science");
    assert.equal(ownerTracks.some((track) => track.id === created.id), true);
    assert.equal(otherTracks.some((track) => track.id === created.id), false);
    assert.equal(await hasKnowledgeBaseTrack(ownerScope, created.id), true);
    assert.equal(await hasKnowledgeBaseTrack(otherScope, created.id), false);
    assert.deepEqual(copied.skills, seed.skills);
    assert.equal(copied.profile.name, seed.profile.name);

    const empty = await createKnowledgeBaseTrack(ownerScope, "New Resume Type");
    const emptyKnowledgeBase = await getKnowledgeBase(empty.id, ownerScope);
    assert.equal(emptyKnowledgeBase.experience.length, 0);
    assert.equal(emptyKnowledgeBase.skills.length, 0);
    assert.equal(emptyKnowledgeBase.profile.name, seed.profile.name);
  } finally {
    await Promise.all([
      rm(ownerDataPath, { recursive: true, force: true }),
      rm(otherDataPath, { recursive: true, force: true }),
    ]);
  }
});

test("Knowledge Base restores append history and remain isolated by account", async () => {
  const scope = randomUUID();
  const otherScope = randomUUID();
  const scopePath = path.join(process.cwd(), ".data", "users", scope);
  const otherPath = path.join(process.cwd(), ".data", "users", otherScope);
  try {
    const original = createEmptyKnowledgeBase("Candidate", "candidate@example.com");
    original.profile.summaryVariants.default = "Original profile summary";
    await updateKnowledgeBase(original, "core-ai", scope);
    const edited = structuredClone(original);
    edited.profile.summaryVariants.default = "Second profile summary";
    await updateKnowledgeBase(edited, "core-ai", scope);

    const beforeRestore = await listKnowledgeBaseVersions("core-ai", scope);
    assert.deepEqual(beforeRestore.map((version) => version.versionNumber), [2, 1]);
    assert.equal(await listKnowledgeBaseVersions("core-ai", otherScope).then((list) => list.length), 0);

    const restored = await restoreKnowledgeBaseVersion(beforeRestore[1].id, "core-ai", scope);
    assert.equal(restored?.profile.summaryVariants.default, "Original profile summary");
    const afterRestore = await listKnowledgeBaseVersions("core-ai", scope);
    assert.deepEqual(afterRestore.map((version) => version.versionNumber), [3, 2, 1]);
    assert.equal(
      (await getKnowledgeBaseVersion(beforeRestore[1].id, "core-ai", scope))?.knowledgeBase.profile.summaryVariants.default,
      "Original profile summary"
    );
    assert.equal(
      (await getKnowledgeBaseVersion(beforeRestore[0].id, "core-ai", scope))?.knowledgeBase.profile.summaryVariants.default,
      "Second profile summary"
    );
    assert.equal(await getKnowledgeBaseVersion(beforeRestore[0].id, "core-ai", otherScope), null);
  } finally {
    await Promise.all([
      rm(scopePath, { recursive: true, force: true }),
      rm(otherPath, { recursive: true, force: true }),
    ]);
  }
});

test("opt-in Knowledge Base synchronization rejects a stale snapshot instead of overwriting newer edits", async () => {
  const scope = randomUUID();
  const scopePath = path.join(process.cwd(), ".data", "users", scope);
  try {
    const initial = createEmptyKnowledgeBase("Candidate", "candidate@example.com");
    initial.profile.summaryVariants.default = "Original";
    await updateKnowledgeBase(initial, "core-ai", scope);
    const expected = await getKnowledgeBase("core-ai", scope);

    const newer = structuredClone(expected);
    newer.profile.summaryVariants.default = "Changed in another editor";
    await updateKnowledgeBase(newer, "core-ai", scope);

    const staleEdit = structuredClone(expected);
    staleEdit.profile.taglines.default = "A stale edit";
    await assert.rejects(
      updateKnowledgeBase(staleEdit, "core-ai", scope, expected),
      /changed during synchronization/
    );
    const current = await getKnowledgeBase("core-ai", scope);
    assert.equal(current.profile.summaryVariants.default, "Changed in another editor");
    assert.notEqual(current.profile.taglines.default, "A stale edit");
  } finally {
    await rm(scopePath, { recursive: true, force: true });
  }
});

test("personal information and profile photos are shared across an account's Knowledge Base types", async () => {
  const scope = randomUUID();
  const userDataPath = path.join(process.cwd(), ".data", "users", scope);

  try {
    const initialKnowledgeBase = createEmptyKnowledgeBase("Initial Name", "candidate@example.com");
    initialKnowledgeBase.profile.contact.portfolio = "https://example.com/legacy";
    await updateKnowledgeBase(initialKnowledgeBase, "core-ai", scope);

    const info = await getPersonalInformation(scope);
    assert.deepEqual(info.portfolioLinks, [
      { id: "legacy-portfolio", label: "Portfolio", url: "https://example.com/legacy", trackIds: ["*"] },
    ]);
    info.name = "Updated Name";
    info.contact.phone = "+1 555 0100";
    info.portfolioLinks = [
      { id: "portfolio-core", label: "Engineering", url: "https://example.com/engineering", trackIds: ["core-ai"] },
      { id: "portfolio-all", label: "Personal site", url: "https://example.com", trackIds: ["*"] },
    ];
    await savePersonalInformation(scope, info);

    const created = await createKnowledgeBaseTrack(scope, "Additional Profile", "core-ai");
    const shared = await getKnowledgeBase(created.id, scope);
    assert.equal(shared.profile.name, "Updated Name");
    assert.equal(shared.profile.contact.phone, "+1 555 0100");
    assert.deepEqual(shared.profile.contact.portfolios, [{ label: "Personal site", url: "https://example.com" }]);
    const core = await getKnowledgeBase("core-ai", scope);
    assert.deepEqual(core.profile.contact.portfolios, [
      { label: "Engineering", url: "https://example.com/engineering" },
      { label: "Personal site", url: "https://example.com" },
    ]);

    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x01]);
    await savePersonalPhoto(scope, png, "image/png");
    const photo = await getProfilePhoto(scope);
    const withPhoto = await getKnowledgeBase(created.id, scope);

    assert.equal(photo?.mimeType, "image/png");
    assert.deepEqual(photo?.data, png);
    assert.equal(withPhoto.profile.gulf.photoAsset, "account-profile-photo");
  } finally {
    await rm(userDataPath, { recursive: true, force: true });
  }
});
