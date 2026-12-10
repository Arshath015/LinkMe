import "server-only";
import type { GenerationRecord, ResolvedResume } from "@/lib/types";
import type { KnowledgeBase, ResumeTrack } from "./types";
import { getKnowledgeBase, updateKnowledgeBase } from "./index";
import { isKnowledgeBaseSectionVisible } from "./visibility";
import type { UserDataScope } from "@/lib/store";

export interface KnowledgeBaseSyncResult {
  updated: number;
  skipped: string[];
}

function sourceBullets(record: GenerationRecord, experienceId: string): (string | null)[] {
  const selection = record.resumeContent.selectedExperience.find(
    (entry) => entry.experienceId === experienceId
  );
  if (!selection) return [];
  return [
    ...selection.selectedBulletIds,
    ...(record.resumeContent.extraBullets ?? [])
      .filter((bullet) => bullet.experienceId === experienceId)
      .map(() => null),
  ];
}

export function attachResumeSourceMap(
  record: GenerationRecord,
  kb: KnowledgeBase
): GenerationRecord {
  const resolvedResume: ResolvedResume = {
    ...record.resolvedResume,
    experience: record.resolvedResume.experience.map((entry, index) => {
      const selectedId = record.resumeContent.selectedExperience[index]?.experienceId;
      const sourceExperienceId =
        entry.sourceExperienceId && kb.experience.some((item) => item.id === entry.sourceExperienceId)
          ? entry.sourceExperienceId
          : selectedId && kb.experience.some((item) => item.id === selectedId)
            ? selectedId
            : undefined;
      if (!sourceExperienceId) return entry;
      const existingMap =
        Array.isArray(entry.sourceBulletIds) && entry.sourceBulletIds.length === entry.bullets.length
          ? entry.sourceBulletIds
          : null;
      const expectedMap = sourceBullets(record, sourceExperienceId);
      return {
        ...entry,
        sourceExperienceId,
        sourceBulletIds: existingMap ??
          (expectedMap.length === entry.bullets.length
            ? expectedMap
            : entry.bullets.map(() => null)),
      };
    }),
    projects: record.resolvedResume.projects.map((project) => {
      if (
        project.sourceProjectId &&
        kb.projects.some((item) => item.id === project.sourceProjectId)
      ) {
        return project;
      }
      const matches = kb.projects.filter((item) => item.name === project.name);
      return matches.length === 1
        ? { ...project, sourceProjectId: matches[0].id }
        : project;
    }),
    skills: record.resolvedResume.skills.map((skill) => {
      if (skill.sourceCategory) return skill;
      const matches = kb.skills.filter((item) => item.category === skill.category);
      return matches.length === 1
        ? { ...skill, sourceCategory: matches[0].category }
        : skill;
    }),
  };
  return { ...record, resolvedResume };
}

function knownWording(text: string, source: { text: string; variants: string[] }): boolean {
  const value = text.trim();
  return [source.text, ...source.variants].some((candidate) => candidate.trim() === value);
}

function splitItems(value: string): string[] {
  return value.split(",").map((item) => item.trim()).filter(Boolean);
}

function normalizeItem(value: string): string {
  return value.trim().toLocaleLowerCase();
}

export async function synchronizeResumeEditsToKnowledgeBase(
  previous: GenerationRecord,
  updated: GenerationRecord,
  scope: UserDataScope
): Promise<KnowledgeBaseSyncResult> {
  const track: ResumeTrack = previous.track ?? previous.resolvedResume.track ?? "core-ai";
  const kb = await getKnowledgeBase(track, scope);
  const expectedCurrent = structuredClone(kb);
  const skipped: string[] = [];
  let updatedCount = 0;

  if (
    previous.resolvedResume.summary !== updated.resolvedResume.summary ||
    previous.resolvedResume.tagline !== updated.resolvedResume.tagline
  ) {
    if (!isKnowledgeBaseSectionVisible(kb, "personal")) {
      skipped.push("Personal information is hidden in this Knowledge Base.");
    } else {
      const domain = previous.domain;
      const oldSummary = previous.resolvedResume.summary;
      const newSummary = updated.resolvedResume.summary;
      if (oldSummary !== newSummary) {
        const existingSummary = Object.values(kb.profile.summaryVariants).includes(newSummary);
        if (kb.profile.summaryVariants[domain] === oldSummary && existingSummary) {
          kb.profile.summaryVariants[domain] = newSummary;
          updatedCount++;
        } else {
          skipped.push("Summary was not synchronized because the edited text is not already supported by a saved profile summary.");
        }
      }
      const oldTagline = previous.resolvedResume.tagline;
      const newTagline = updated.resolvedResume.tagline;
      if (oldTagline !== newTagline) {
        const existingTagline = Object.values(kb.profile.taglines).includes(newTagline);
        if (kb.profile.taglines[domain] === oldTagline && existingTagline) {
          kb.profile.taglines[domain] = newTagline;
          updatedCount++;
        } else {
          skipped.push("Tagline was not synchronized because the edited text is not already supported by a saved profile tagline.");
        }
      }
    }
  }

  const previousExperiences = new Map(
    previous.resolvedResume.experience
      .filter((entry) => entry.sourceExperienceId)
      .map((entry) => [entry.sourceExperienceId!, entry])
  );
  for (const edited of updated.resolvedResume.experience) {
    const experienceId = edited.sourceExperienceId;
    const before = experienceId ? previousExperiences.get(experienceId) : undefined;
    if (!experienceId || !before) continue;
    if (!isKnowledgeBaseSectionVisible(kb, "experience")) {
      skipped.push(`Experience "${edited.company}" is hidden and was not synchronized.`);
      continue;
    }
    const sourceMatches = kb.experience.filter((entry) => entry.id === experienceId);
    if (sourceMatches.length !== 1) {
      skipped.push(`Experience "${edited.company}" has no unique Knowledge Base source.`);
      continue;
    }
    const source = sourceMatches[0];
    const beforeIds = before.sourceBulletIds;
    const editedIds = edited.sourceBulletIds;
    if (
      !beforeIds ||
      !editedIds ||
      beforeIds.length !== before.bullets.length ||
      editedIds.length !== edited.bullets.length
    ) {
      skipped.push(`Experience bullets for "${edited.company}" could not be mapped safely.`);
      continue;
    }
    const idCounts = (ids: (string | null)[]) => {
      const result = new Map<string, number>();
      for (const id of ids) {
        if (id) result.set(id, (result.get(id) ?? 0) + 1);
      }
      return result;
    };
    const oldCounts = idCounts(beforeIds);
    const newCounts = idCounts(editedIds);
    const restructuredIds = new Set(
      [...oldCounts, ...newCounts]
        .filter(([id, count]) => count > 1 || (oldCounts.get(id) ?? 0) > 1)
        .map(([id]) => id)
    );
    for (const bulletId of restructuredIds) {
      const oldGroup = beforeIds.flatMap((id, index) => id === bulletId ? [before.bullets[index]] : []);
      const newGroup = editedIds.flatMap((id, index) => id === bulletId ? [edited.bullets[index]] : []);
      if (JSON.stringify(oldGroup) !== JSON.stringify(newGroup)) {
        skipped.push(
          `A restructured bullet for "${edited.company}" was not synchronized because its source text is shared across multiple output bullets.`
        );
      }
    }
    const oldById = new Map(
      beforeIds.flatMap((id, index) =>
        id && oldCounts.get(id) === 1 && (newCounts.get(id) ?? 0) <= 1
          ? [[id, before.bullets[index]] as const]
          : []
      )
    );
    const newById = new Map(
      editedIds.flatMap((id, index) =>
        id && oldCounts.get(id) === 1 && newCounts.get(id) === 1
          ? [[id, edited.bullets[index]] as const]
          : []
      )
    );
    if (beforeIds.some(
      (id, index) => id === null && editedIds[index] === null && before.bullets[index] !== edited.bullets[index]
    )) {
      skipped.push(`Merged or additional bullets for "${edited.company}" have no single source and were not synchronized.`);
    }
    for (const [bulletId, oldText] of oldById) {
      const matches = source.bullets.filter((bullet) => bullet.id === bulletId);
      if (matches.length !== 1 || !knownWording(oldText, matches[0])) {
        if (newById.get(bulletId) !== oldText) {
          skipped.push(`A bullet for "${edited.company}" no longer matches its source.`);
        }
        continue;
      }
      const newText = newById.get(bulletId);
      if (newText === undefined) {
        source.bullets = source.bullets.filter((bullet) => bullet.id !== bulletId);
        updatedCount++;
      } else if (oldText !== newText) {
        if (!knownWording(newText, matches[0])) {
          skipped.push(`An edited bullet for "${edited.company}" was not synchronized because its wording is not already supported by that source.`);
          continue;
        }
        matches[0].text = newText;
        updatedCount++;
      }
    }
  }

  const previousProjects = new Map(
    previous.resolvedResume.projects
      .filter((project) => project.sourceProjectId)
      .map((project) => [project.sourceProjectId!, project])
  );
  for (const edited of updated.resolvedResume.projects) {
    const projectId = edited.sourceProjectId;
    const before = projectId ? previousProjects.get(projectId) : undefined;
    if (!projectId || !before) continue;
    if (!isKnowledgeBaseSectionVisible(kb, "projects")) {
      skipped.push(`Project "${edited.name}" is hidden and was not synchronized.`);
      continue;
    }
    const matches = kb.projects.filter((project) => project.id === projectId);
    if (matches.length !== 1) {
      skipped.push(`Project "${edited.name}" has no unique Knowledge Base source.`);
      continue;
    }
    const source = matches[0];
    if (before.name !== edited.name) {
      skipped.push(`Project name for "${before.name}" was not synchronized because it has no alternate saved source value.`);
    }
    if ((before.subtitle ?? "") !== (edited.subtitle ?? "")) {
      skipped.push(`Project subtitle for "${before.name}" was not synchronized because it has no alternate saved source value.`);
    }
    if (before.text !== edited.text) {
      if (source.text !== before.text) {
        skipped.push(`Project description for "${before.name}" was not synchronized because its source changed.`);
      } else if (source.variants.includes(edited.text)) {
        source.text = edited.text;
        updatedCount++;
      } else {
        skipped.push(`Project description for "${before.name}" was not synchronized because the edited wording is not already supported by that source.`);
      }
    }
    if (before.stack !== edited.stack) {
      const sourceStack = new Set(source.stack.map(normalizeItem));
      const editedStack = splitItems(edited.stack);
      if (source.stack.join(", ") !== before.stack) {
        skipped.push(`Project stack for "${before.name}" was not synchronized because its source changed.`);
      } else if (editedStack.every((item) => sourceStack.has(normalizeItem(item)))) {
        source.stack = editedStack;
        updatedCount++;
      } else {
        skipped.push(`New project technologies for "${before.name}" were not synchronized because they are not in its saved source.`);
      }
    }
  }

  if (isKnowledgeBaseSectionVisible(kb, "skills")) {
    const updatedSkills = new Map(
      updated.resolvedResume.skills
        .filter((skill) => skill.sourceCategory)
        .map((skill) => [skill.sourceCategory!, skill])
    );
    for (const before of previous.resolvedResume.skills) {
      const category = before.sourceCategory;
      const edited = category ? updatedSkills.get(category) : undefined;
      if (!category) continue;
      const matches = kb.skills.filter((skill) => skill.category === category);
      if (matches.length !== 1) {
        skipped.push(`Skills in "${category}" have no unique Knowledge Base source.`);
        continue;
      }
      const source = matches[0];
      const oldItems = new Set(splitItems(before.items).map(normalizeItem));
      const newItems = new Set(splitItems(edited?.items ?? "").map(normalizeItem));
      const removed = [...oldItems].filter((item) => !newItems.has(item));
      if (removed.length) {
        const oldLength = source.items.length;
        source.items = source.items.filter((item) => !removed.includes(normalizeItem(item)));
        updatedCount += oldLength - source.items.length;
      }
      if (edited && [...newItems].some((item) => !oldItems.has(item) && !source.items.some((sourceItem) => normalizeItem(sourceItem) === item))) {
        skipped.push(`New skills in "${edited.category}" were not synchronized because they lack a Knowledge Base source.`);
      }
    }
  } else if (previous.resolvedResume.skills.some((skill) => skill.items !== updated.resolvedResume.skills.find((item) => item.sourceCategory === skill.sourceCategory)?.items)) {
    skipped.push("Skills are hidden in this Knowledge Base.");
  }

  if (updatedCount > 0) await updateKnowledgeBase(kb, track, scope, expectedCurrent);
  return { updated: updatedCount, skipped };
}
