import type { EntryCategory, ExperienceEntry, KnowledgeBase, ProjectEntry } from "./types";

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

/** Migrates older project records using only explicit company references in their metadata. */
export function normalizeProjectExperienceLinks(kb: KnowledgeBase): KnowledgeBase {
  const experienceIds = new Set(kb.experience.map((experience) => experience.id));
  return {
    ...kb,
    projects: kb.projects.map((project) => {
      if (project.experienceIds !== undefined) {
        return {
          ...project,
          experienceIds: [...new Set(project.experienceIds.filter((id) => experienceIds.has(id)))],
        };
      }
      return { ...project, experienceIds: inferExperienceIds(project, kb.experience) };
    }),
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
  if (linkedProjectIds.size === 0) return true;
  return selectedProjectIds.length > 0 && selectedProjectIds.every((id) => linkedProjectIds.has(id));
}

export function hasValidClaimPlacement(
  projects: ProjectEntry[],
  placement: string | undefined,
  selectedProjectIdsByExperience: Record<string, string[]>,
  hasKnowledgeBaseEvidence: boolean
): boolean {
  if (hasKnowledgeBaseEvidence) return true;
  if (!placement) return false;
  if (placement === "general") return true;

  const [kind, ...ids] = placement.split("|");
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
}
