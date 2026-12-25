import type {
  EntryCategory,
  ExperienceEntry,
  KnowledgeBase,
  ProjectEntry,
  ProjectExperienceReference,
} from "./types";

export type ProjectCategoryFilter = EntryCategory | "all";

export interface ProjectFilters {
  category: ProjectCategoryFilter;
  experienceId: string;
  search: string;
}

export function filterKnowledgeBaseProjects(
  projects: ProjectEntry[],
  filters: ProjectFilters
): ProjectEntry[] {
  const search = filters.search.trim().toLowerCase();
  return projects.filter((project) => {
    const matchesCategory =
      filters.category === "all" ||
      project.category === filters.category;
    const matchesExperience =
      filters.experienceId === "all" ||
      project.experienceIds?.includes(filters.experienceId) === true;
    const matchesSearch =
      !search ||
      [project.name, project.subtitle, project.text, ...project.stack, ...project.tags]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(search);
    return matchesCategory && matchesExperience && matchesSearch;
  });
}

const NON_DISTINCT_COMPANY_WORDS = new Set([
  "company",
  "inc",
  "limited",
  "llc",
  "llp",
  "ltd",
  "private",
  "projects",
  "pvt",
  "technologies",
  "technology",
]);

function words(value: string): Set<string> {
  return new Set(value.toLowerCase().match(/[a-z0-9]+/g) ?? []);
}

function normalizedCompany(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function normalizedReference(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9]+/g, "");
}

function referenceTitles(experience: ExperienceEntry): string[] {
  return Object.values(experience.titleVariants).map(normalizedReference).filter(Boolean);
}

function experienceReference(experience: ExperienceEntry): ProjectExperienceReference {
  return {
    experienceId: experience.id,
    company: experience.company,
    title: Object.values(experience.titleVariants).find(Boolean),
    startDate: experience.startDate,
    endDate: experience.endDate,
  };
}

function matchesExperienceReference(
  reference: ProjectExperienceReference,
  experience: ExperienceEntry
): boolean {
  if (reference.experienceId && reference.experienceId === experience.id) return true;
  const company = normalizedCompany(reference.company ?? "");
  if (!company || company !== normalizedCompany(experience.company)) return false;
  if (reference.startDate && reference.startDate !== experience.startDate) return false;
  if (reference.endDate !== undefined && reference.endDate !== experience.endDate) return false;
  const title = normalizedReference(reference.title ?? "");
  return !title || referenceTitles(experience).includes(title);
}

function legacyProjectReferences(experience: ExperienceEntry): unknown[] {
  const legacy = experience as ExperienceEntry & {
    projectIds?: unknown;
    linkedProjects?: unknown;
    projectNames?: unknown;
    linkedProjectNames?: unknown;
  };
  return [
    ...(Array.isArray(legacy.projectIds) ? legacy.projectIds : []),
    ...(Array.isArray(legacy.linkedProjects) ? legacy.linkedProjects : []),
    ...(Array.isArray(legacy.projectNames) ? legacy.projectNames : []),
    ...(Array.isArray(legacy.linkedProjectNames) ? legacy.linkedProjectNames : []),
  ];
}

function projectIdFromLegacyReference(reference: unknown, projects: ProjectEntry[]): string | null {
  if (typeof reference === "string") {
    const value = reference.trim();
    if (!value) return null;
    const byId = projects.find((project) => project.id === value);
    if (byId) return byId.id;
    const key = normalizedReference(value);
    const byTitle = projects.find((project) =>
      [project.name, project.subtitle ?? ""].some((title) => normalizedReference(title) === key)
    );
    return byTitle?.id ?? null;
  }
  if (!reference || typeof reference !== "object" || Array.isArray(reference)) return null;
  const value = reference as Record<string, unknown>;
  const id = [value.projectId, value.id].find((item): item is string => typeof item === "string");
  if (id) {
    const match = projects.find((project) => project.id === id);
    if (match) return match.id;
  }
  const title = [value.projectName, value.name, value.title, value.slug].find(
    (item): item is string => typeof item === "string"
  );
  if (!title) return null;
  const key = normalizedReference(title);
  return projects.find((project) =>
    [project.name, project.subtitle ?? ""].some((candidate) => normalizedReference(candidate) === key)
  )?.id ?? null;
}

export function experienceIdsForCompany(company: string, experiences: ExperienceEntry[]): string[] {
  const normalized = normalizedCompany(company);
  if (!normalized) return [];
  const experience = experiences.find((entry) => normalizedCompany(entry.company) === normalized);
  return experience ? [experience.id] : [];
}

function inferExperienceIds(project: ProjectEntry, experiences: ExperienceEntry[]): string[] {
  const projectWords = words(project.subtitle ?? "");
  return experiences
    .filter((experience) =>
      [...words(experience.company)].some(
        (word) => word.length >= 4 && !NON_DISTINCT_COMPANY_WORDS.has(word) && projectWords.has(word)
      )
    )
    .map((experience) => experience.id);
}

/** Canonicalizes links on both sides while preserving stable project IDs and legacy title references. */
export function normalizeProjectExperienceLinks(kb: KnowledgeBase): KnowledgeBase {
  const projectIds = new Set(kb.projects.map((project) => project.id));
  const projectById = new Map(kb.projects.map((project) => [project.id, project]));
  const experienceIds = new Set(kb.experience.map((experience) => experience.id));
  const linksByProject = new Map<string, Set<string>>();
  const linksByExperience = new Map<string, Set<string>>();
  const addLink = (projectId: string, experienceId: string) => {
    if (!projectIds.has(projectId) || !kb.experience.some((entry) => entry.id === experienceId)) return;
    const experienceIds = linksByProject.get(projectId) ?? new Set<string>();
    experienceIds.add(experienceId);
    linksByProject.set(projectId, experienceIds);
    const linkedProjectIds = linksByExperience.get(experienceId) ?? new Set<string>();
    linkedProjectIds.add(projectId);
    linksByExperience.set(experienceId, linkedProjectIds);
  };

  for (const experience of kb.experience) {
    const canonicalProjectIds = (experience.linkedProjectIds ?? []).filter((projectId) => {
      const project = projectById.get(projectId);
      if (!project) return false;
      const storedExperienceIds = project.experienceIds;
      return storedExperienceIds === undefined ||
        (storedExperienceIds.length > 0 && storedExperienceIds.every((id) => !experienceIds.has(id)));
    });
    const legacyProjectIds = legacyProjectReferences(experience)
        .map((reference) => projectIdFromLegacyReference(reference, kb.projects))
        .filter((id): id is string => Boolean(id));
    for (const projectId of [...canonicalProjectIds, ...legacyProjectIds]) {
      addLink(projectId, experience.id);
    }
  }

  const normalizedProjects = kb.projects.map((project) => {
    const references = project.experienceReferences ?? [];
    const explicitlyUnlinkedExperienceIds = new Set(
      project.experienceIds?.length === 0
        ? kb.experience
            .filter((experience) => experience.linkedProjectIds?.includes(project.id))
            .map((experience) => experience.id)
        : []
    );
    const matchedReferenceIds = kb.experience
      .filter(
        (experience) =>
          !explicitlyUnlinkedExperienceIds.has(experience.id) &&
          references.some((reference) => matchesExperienceReference(reference, experience))
      )
      .map((experience) => experience.id);
    const validExistingIds = (project.experienceIds ?? []).filter((id) =>
      kb.experience.some((experience) => experience.id === id)
    );
    const inferredIds =
      (project.experienceIds === undefined ||
        ((project.experienceIds?.length ?? 0) > 0 && validExistingIds.length === 0)) &&
      references.length === 0
        ? inferExperienceIds(project, kb.experience)
        : [];
    for (const experienceId of [...validExistingIds, ...matchedReferenceIds, ...inferredIds]) {
      addLink(project.id, experienceId);
    }

    const linkedIds = [...(linksByProject.get(project.id) ?? [])];
    const currentReferences = linkedIds.flatMap((id) => {
      const experience = kb.experience.find((entry) => entry.id === id);
      return experience ? [experienceReference(experience)] : [];
    });
    const preservedReferences = references.filter(
      (reference) =>
        !kb.experience.some(
          (experience) =>
            (linkedIds.includes(experience.id) || explicitlyUnlinkedExperienceIds.has(experience.id)) &&
            matchesExperienceReference(reference, experience)
        )
    );
    return {
      ...project,
      experienceIds: linkedIds,
      experienceReferences: [...preservedReferences, ...currentReferences],
    };
  });

  return {
    ...kb,
    experience: kb.experience.map((experience) => ({
      ...experience,
      linkedProjectIds: [...(linksByExperience.get(experience.id) ?? [])],
    })),
    projects: normalizedProjects,
  };
}

export function normalizeKnowledgeBaseEntries(kb: KnowledgeBase): KnowledgeBase {
  const linked = normalizeProjectExperienceLinks(kb);
  return {
    ...linked,
    experience: linked.experience.map((entry) => ({
      ...entry,
      category: entry.category ?? "job",
    })),
    projects: linked.projects.map((project) => ({
      ...project,
      category: project.category ?? (project.experienceIds?.length ? "job" : "personal-project"),
    })),
  };
}

export function projectsForExperience(projects: ProjectEntry[], experienceId: string): ProjectEntry[] {
  return projects.filter((project) => project.experienceIds?.includes(experienceId));
}

export function hasValidExperienceProjectSelection(
  projects: ProjectEntry[],
  experienceId: string,
  selectedProjectIds: string[]
): boolean {
  const linkedProjectIds = new Set(
    projectsForExperience(projects, experienceId).map((project) => project.id)
  );
  return selectedProjectIds.every((id) => linkedProjectIds.has(id));
}

export function hasValidClaimPlacement(
  projects: ProjectEntry[],
  placement: string | string[] | undefined,
  selectedProjectIdsByExperience: Record<string, string[]>,
  hasKnowledgeBaseEvidence: boolean
): boolean {
  if (hasKnowledgeBaseEvidence) return true;
  const placements = typeof placement === "string" ? [placement] : placement ?? [];
  return placements.length > 0 && placements.every((value) => {
    if (value === "general") return true;
    const [kind, ...ids] = value.split("|");
    if (kind === "p") return Boolean(ids[0]);
    const experienceIds = kind === "e" ? ids.slice(0, 1) : kind === "b" ? ids : [];
    return (
      experienceIds.length > 0 &&
      experienceIds.every((experienceId) =>
        hasValidExperienceProjectSelection(
          projects,
          experienceId,
          selectedProjectIdsByExperience[experienceId] ?? []
        )
      )
    );
  });
}
