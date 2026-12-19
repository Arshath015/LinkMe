import type { KnowledgeBase } from "@/lib/knowledge-base/types";
import type { KnowledgeBaseEvidenceType, ResolvedResume, ResumeEvidenceReference } from "@/lib/types";

function isEvidenceSectionVisible(
  reference: ResumeEvidenceReference,
  visibility: Record<string, boolean>,
  kb: KnowledgeBase
): boolean {
  const sectionByType: Partial<Record<KnowledgeBaseEvidenceType, string>> = {
    experience: "experience",
    achievement: "experience",
    project: "projects",
    skill: "skills",
    education: "education",
    certification: "certifications",
    profile: "personal",
    publication: "publications",
    leadership: "leadership",
    language: "personal",
  };
  const section = reference.sourceType === "candidate-confirmation"
    ? ({ experience: "experience", project: "projects", skills: "skills" } as const)[
        reference.sourceId.split("/")[0] as "experience" | "project" | "skills"
      ]
    : sectionByType[reference.sourceType];
  if (section && visibility[section] === false) return false;
  if (reference.sourceType === "custom-section") {
    const sectionId = reference.sourceId.split("/")[0];
    return visibility[sectionId] !== false &&
      kb.customSections?.some((item) => item.id === sectionId && item.includeInResume === true) === true;
  }
  return true;
}

function resumeContainsEvidence(resume: ResolvedResume, reference: ResumeEvidenceReference): boolean {
  const text = reference.text.toLowerCase();
  if (reference.sourceType === "achievement") {
    return resume.experience.some((entry) => entry.bullets.some((bullet) => bullet.toLowerCase().includes(text)));
  }
  if (reference.sourceType === "project") {
    return resume.projects.some((project) =>
      `${project.stack} ${project.text}`.toLowerCase().includes(text)
    );
  }
  if (reference.sourceType === "skill") {
    return resume.skills.some((skill) => skill.items.toLowerCase().includes(text));
  }
  if (reference.sourceType === "education") {
    return resume.education.some((entry) =>
      [entry.degree, entry.field ?? "", entry.detail, entry.institution].join(" ").toLowerCase().includes(text)
    );
  }
  if (reference.sourceType === "certification") {
    return resume.certifications.some((item) =>
      [item.name, item.issuer, item.detail ?? ""].join(" ").toLowerCase().includes(text)
    );
  }
  return true;
}

export function isKnowledgeBaseSectionVisible(kb: KnowledgeBase, sectionId: string): boolean {
  return kb.sectionVisibility?.[sectionId] !== false;
}

export function visibleKnowledgeBase(kb: KnowledgeBase): KnowledgeBase {
  const visibility = kb.sectionVisibility ?? {};
  const visibleExperience = visibility.experience === false ? [] : kb.experience;
  const visibleProjects = visibility.projects === false ? [] : kb.projects;
  const visibleSkills = visibility.skills === false ? [] : kb.skills;
  const visibleEducation = visibility.education === false ? [] : kb.education;
  const visibleCertifications = visibility.certifications === false ? [] : kb.certifications;
  const visibleCustomSections = (kb.customSections ?? []).filter(
    (section) => visibility[section.id] !== false && section.includeInResume === true
  );
  const visibleExperienceIds = new Set(visibleExperience.map((entry) => entry.id));
  const visibleProjectIds = new Set(visibleProjects.map((entry) => entry.id));

  const confirmedSkillClaims = (kb.confirmedSkillClaims ?? []).filter((claim) => {
    if (claim.placementType === "skills") return visibility.skills !== false;
    if (claim.placementType === "experience") return Boolean(claim.placementId && visibleExperienceIds.has(claim.placementId));
    return Boolean(claim.placementId && visibleProjectIds.has(claim.placementId));
  });
  const referencedClaimGroupIds = new Set(
    confirmedSkillClaims.flatMap((claim) => claim.evidenceGroupId ? [claim.evidenceGroupId] : [])
  );

  return {
    ...kb,
    profile: visibility.personal === false
      ? { ...kb.profile, taglines: {}, summaryVariants: {} }
      : kb.profile,
    experience: visibleExperience,
    projects: visibleProjects,
    skills: visibleSkills,
    education: visibleEducation,
    certifications: visibleCertifications,
    customSections: visibleCustomSections,
    publicationsAndLeadership: {
      ...kb.publicationsAndLeadership,
      publications: visibility.publications === false ? [] : kb.publicationsAndLeadership.publications,
      leadership: visibility.leadership === false ? [] : kb.publicationsAndLeadership.leadership,
    },
    confirmedSkillClaims,
    confirmedSkillClaimGroups: (kb.confirmedSkillClaimGroups ?? []).filter((group) =>
      referencedClaimGroupIds.has(group.id)
    ),
  };
}

export function applyKnowledgeBaseVisibilityToResume(
  resume: ResolvedResume,
  kb: KnowledgeBase
): ResolvedResume {
  const visibility = kb.sectionVisibility ?? {};
  const visibleCustomSectionIds = new Set(
    (kb.customSections ?? [])
      .filter((section) => visibility[section.id] !== false && section.includeInResume === true)
      .map((section) => section.id)
  );
  const visibleCustomSectionTitles = new Set(
    (kb.customSections ?? [])
      .filter((section) => visibility[section.id] !== false && section.includeInResume === true)
      .map((section) => section.title)
  );
  const customSectionTitleCounts = new Map<string, number>();
  for (const section of kb.customSections ?? []) {
    customSectionTitleCounts.set(section.title, (customSectionTitleCounts.get(section.title) ?? 0) + 1);
  }
  return {
    ...resume,
    ...(visibility.personal === false ? { tagline: "", summary: "" } : {}),
    experience: visibility.experience === false ? [] : resume.experience,
    projects: visibility.projects === false ? [] : resume.projects,
    skills: visibility.skills === false ? [] : resume.skills,
    education: visibility.education === false ? [] : resume.education,
    certifications: visibility.certifications === false ? [] : resume.certifications,
    customSections: (resume.customSections ?? []).filter(
      (section) =>
        section.id !== undefined
          ? visibleCustomSectionIds.has(section.id)
          : customSectionTitleCounts.get(section.title) === 1 && visibleCustomSectionTitles.has(section.title)
    ),
    evidenceReferences: (resume.evidenceReferences ?? []).filter(
      (reference) =>
        isEvidenceSectionVisible(reference, visibility, kb) && resumeContainsEvidence(resume, reference)
    ),
    includePublications: visibility.publications === false ? false : resume.includePublications,
    includeLeadership: visibility.leadership === false ? false : resume.includeLeadership,
  };
}
