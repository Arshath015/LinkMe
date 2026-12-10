import "server-only";
import path from "node:path";
import { getKnowledgeBase } from "@/lib/knowledge-base";
import type { UserDataScope } from "@/lib/store";
import type {
  ResumeContent,
  ResolvedResume,
  ResolvedExperience,
  ResolvedEducation,
  ResolvedSkillGroup,
  ResolvedProject,
  ResolvedCustomSection,
} from "@/lib/types";
import type { KnowledgeBase, ProjectEntry, ResumeFormat, ResumeTrack } from "@/lib/knowledge-base/types";
import { visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import { normalizeResolvedResumeSkills } from "@/lib/resume/skill-normalization";

export type { ResolvedResume, ResolvedExperience, ResolvedEducation, ResolvedSkillGroup, ResolvedProject } from "@/lib/types";

function formatDateRange(start: string, end: string | null, endLabel: string) {
  const monthNames = [
    "Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec",
  ];
  const labelDate = (value: string) => {
    const [year, month] = value.split("-");
    const monthIndex = Number(month) - 1;
    return month && monthNames[monthIndex] ? `${monthNames[monthIndex]} ${year}` : year;
  };
  const startLabel = start ? labelDate(start) : "";
  let finishLabel = endLabel || "Present";
  if (end !== null) finishLabel = endLabel && endLabel !== end ? endLabel : labelDate(end);
  if (!startLabel) return finishLabel;
  return finishLabel ? `${startLabel} - ${finishLabel}` : startLabel;
}

export function customSectionsForResume(kb: KnowledgeBase): ResolvedCustomSection[] {
  return (kb.customSections ?? [])
    .filter((section) => section.includeInResume === true)
    .map((section) => ({
      id: section.id,
      title: section.title,
      fields: section.fields.map(({ id, label }) => ({ id, label })),
      entries: section.entries
        .map((entry) =>
          Object.fromEntries(
            section.fields.map((field) => [field.id, (entry.values[field.id] ?? "").trim()])
          )
        )
        .filter((entry) => Object.values(entry).some(Boolean)),
    }))
    .filter((section) => section.entries.length > 0);
}

export function resolveProjectEntries(projectIds: string[], projects: ProjectEntry[]): ResolvedProject[] {
  return projectIds
    .map((id) => projects.find((project) => project.id === id))
    .filter((project): project is ProjectEntry => Boolean(project))
    .map((project) => ({
      name: project.name,
      subtitle: project.subtitle,
      stack: project.stack.join(", "),
      text: project.text,
      sourceProjectId: project.id,
    }));
}

/**
 * Turns an AI-selected ResumeContent (which references knowledge-base ids) into
 * fully resolved, render-ready text. This is the ONLY place ids are turned into
 * prose, and it only ever copies text that already exists in the knowledge base
 * (plus optional light edits the user made via `customBulletText`) - it never
 * invents content, which keeps the "no fabrication" guarantee enforceable in code
 * rather than relying solely on the LLM prompt.
 */
export async function resolveResume(
  content: ResumeContent,
  format: ResumeFormat,
  track: ResumeTrack = "core-ai",
  dataScope: UserDataScope = "legacy"
): Promise<ResolvedResume> {
  const kb: KnowledgeBase = visibleKnowledgeBase(await getKnowledgeBase(track, dataScope));
  const domain = content.domain || "default";

  const experience: ResolvedExperience[] = content.selectedExperience.map((sel) => {
    const entry = kb.experience.find((e) => e.id === sel.experienceId);
    if (!entry) throw new Error(`Unknown experience id: ${sel.experienceId}`);
    const sourceBulletIds: (string | null)[] = [];
    const bullets = sel.selectedBulletIds
      .map((bid) => {
        const custom = sel.customBulletText?.[bid];
        if (custom) {
          sourceBulletIds.push(bid);
          return custom;
        }
        const bullet = entry.bullets.find((b) => b.id === bid);
        if (bullet) sourceBulletIds.push(bid);
        return bullet?.text;
      })
      .filter((t): t is string => Boolean(t));

    for (const extra of content.extraBullets ?? []) {
      if (extra.experienceId === entry.id) {
        bullets.push(extra.text);
        sourceBulletIds.push(null);
      }
    }

    return {
      title: sel.title || entry.titleVariants[domain] || entry.titleVariants.default,
      company: entry.company,
      location: entry.location,
      dateRange: formatDateRange(entry.startDate, entry.endDate, entry.endDateLabel),
      contextLine: entry.contextLine,
      bullets,
      sourceExperienceId: entry.id,
      sourceBulletIds,
    };
  });

  const education: ResolvedEducation[] = kb.education.map((e) => ({
    degree: e.degree,
    field: e.field,
    detail: e.detail,
    institution: e.institution,
    location: e.location,
    dateRange: [e.startYear, e.endYear].filter((year) => year > 0).join(" - "),
  }));

  const skills: ResolvedSkillGroup[] = content.selectedSkillCategories.map((s) => ({
    category: s.category,
    items: s.items.join(", "),
    sourceCategory: s.category,
  }));

  const projects = resolveProjectEntries(content.selectedProjectIds, kb.projects);

  const certifications = content.includeCertifications ? kb.certifications : [];

  const resolved: ResolvedResume = {
    format,
    track,
    domain,
    name: kb.profile.name,
    tagline:
      kb.sectionVisibility?.personal === false
        ? ""
        : content.tagline || kb.profile.taglines[domain] || kb.profile.taglines.default || "",
    location: [kb.profile.location.city, kb.profile.location.country].filter(Boolean).join(", "),
    contact: kb.profile.contact,
    summary: kb.sectionVisibility?.personal === false ? "" : content.summary,
    experience,
    education,
    skills,
    projects,
    certifications,
    customSections: customSectionsForResume(kb),
    includePublications: content.includePublications && kb.sectionVisibility?.publications !== false,
    includeLeadership: content.includeLeadership && kb.sectionVisibility?.leadership !== false,
  };

  if (format === "gulf") {
    const g = kb.profile.gulf;
    resolved.gulfPersonalDetails = {
      nationality: g.nationality,
      passportNo: g.passportNo,
      maritalStatus: g.maritalStatus,
      currentLocationLabel: g.currentLocationLabel,
      availability: g.availability,
      languages: g.languages.map((l) => `${l.name} (${l.level})`).join(", "),
      willingToRelocate: g.willingToRelocate,
    };
    if (g.photoAsset === "account-profile-photo") {
      resolved.photoAsset = g.photoAsset;
    } else if (g.photoAsset) {
      resolved.photoAbsolutePath = path.join(
        process.cwd(),
        "src",
        "data",
        "assets",
        path.basename(g.photoAsset)
      );
    }
  }

  return normalizeResolvedResumeSkills(resolved);
}
