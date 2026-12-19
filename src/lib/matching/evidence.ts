import {
  atsAlignmentKeywords,
  canonicalJdKeywordKey,
  isAtsAlignmentKeyword,
  uniqueJdKeywords,
} from "@/lib/jd/keywords";
import { keywordMatches } from "@/lib/matching/ats-score";
import { visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import { evidenceForConfirmedSkillClaim } from "@/lib/knowledge-base/confirmed-claims";
import type { KnowledgeBase } from "@/lib/knowledge-base/types";
import { verifiedCandidateKeywordAssessments } from "@/lib/matching/candidate-keyword-assessment";
import type {
  ExperienceYearsAssessment,
  JDAnalysis,
  JDGapAnalysis,
  KnowledgeBaseEvidence,
  KnowledgeBaseEvidenceType,
  ResumeEvidenceReference,
  RequirementAssessment,
  RequirementStatus,
  ResolvedResume,
} from "@/lib/types";

const stopWords = new Set([
  "and", "are", "as", "at", "be", "by", "for", "from", "in", "into", "is", "of", "on", "or", "the", "to", "with",
]);

function relatedTextMatch(text: string, requirement: string): boolean {
  const terms = requirement.toLowerCase().match(/[a-z0-9+#.]+/g) ?? [];
  const meaningful = [...new Set(terms.filter((term) => term.length > 2 && !stopWords.has(term)))];
  if (meaningful.length < 2) return false;
  const normalizedText = text.toLowerCase();
  const overlap = meaningful.filter((term) => keywordMatches(normalizedText, term)).length;
  return overlap >= Math.max(2, Math.ceil(meaningful.length * 0.6));
}

function sourceMatches(
  keyword: string,
  text: string,
  fields: Omit<KnowledgeBaseEvidence, "keyword" | "text" | "strength">,
  allowRelated = true
): KnowledgeBaseEvidence | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  if (keywordMatches(trimmed, keyword)) {
    return { ...fields, keyword, text: trimmed, strength: "direct" };
  }
  if (allowRelated && relatedTextMatch(trimmed, keyword)) {
    return { ...fields, keyword, text: trimmed, strength: "related" };
  }
  return null;
}

function sourceId(type: KnowledgeBaseEvidenceType, id: string): string {
  return `${type}:${id}`;
}

function parseStableSourceParts(value: string): unknown[] | null {
  try {
    const parsed: unknown = JSON.parse(value);
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function findKnowledgeBaseEvidence(kb: KnowledgeBase, keyword: string): KnowledgeBaseEvidence[] {
  const visible = visibleKnowledgeBase(kb);
  const evidence: KnowledgeBaseEvidence[] = [];

  for (const experience of visible.experience) {
    const roleLabel = `${Object.values(experience.titleVariants).find(Boolean) ?? "Role"} at ${experience.company}`;
    const relatedProjectIds = visible.projects
      .filter((project) => project.experienceIds?.includes(experience.id))
      .map((project) => project.id);
    const relatedProjectLabels = visible.projects
      .filter((project) => project.experienceIds?.includes(experience.id))
      .map((project) => project.name);
    for (const bullet of experience.bullets) {
      const match = sourceMatches(
        keyword,
        bullet.text,
        {
          id: sourceId("achievement", `${experience.id}/${bullet.id}`),
          sourceType: "achievement",
          sourceId: `${experience.id}/${bullet.id}`,
          sourceLabel: roleLabel,
          relatedExperienceIds: [experience.id],
          relatedProjectIds,
          relatedExperienceLabels: [roleLabel],
          relatedProjectLabels,
        },
        false
      );
      if (match) evidence.push(match);
    }
    for (const text of [...Object.values(experience.titleVariants), experience.contextLine ?? ""]) {
      const match = sourceMatches(
        keyword,
        text,
        {
          id: sourceId("experience", experience.id),
          sourceType: "experience",
          sourceId: experience.id,
          sourceLabel: roleLabel,
          relatedExperienceIds: [experience.id],
          relatedProjectIds,
          relatedExperienceLabels: [roleLabel],
          relatedProjectLabels,
        }
      );
      if (match) evidence.push({ ...match, strength: "related" });
    }
  }

  for (const project of visible.projects) {
    const linkedExperiences = visible.experience.filter((experience) =>
      project.experienceIds?.includes(experience.id)
    );
    for (const text of [project.text, project.stack.join(", "), ...project.variants]) {
      const match = sourceMatches(
        keyword,
        text,
        {
          id: sourceId("project", project.id),
          sourceType: "project",
          sourceId: project.id,
          sourceLabel: project.name,
          relatedExperienceIds: linkedExperiences.map((experience) => experience.id),
          relatedExperienceLabels: linkedExperiences.map(
            (experience) => `${Object.values(experience.titleVariants).find(Boolean) ?? "Role"} at ${experience.company}`
          ),
        }
      );
      if (match) evidence.push(match);
    }
  }

  visible.skills.forEach((category) => {
    category.items.forEach((item) => {
      const sourceKey = JSON.stringify([category.category, item]);
      const match = sourceMatches(
        keyword,
        item,
        {
          id: sourceId("skill", sourceKey),
          sourceType: "skill",
          sourceId: sourceKey,
          sourceLabel: category.category,
          relatedExperienceIds: visible.experience
            .filter((experience) =>
              experience.bullets.some((bullet) => keywordMatches(bullet.text, item))
            )
            .map((experience) => experience.id),
          relatedExperienceLabels: visible.experience
            .filter((experience) =>
              experience.bullets.some((bullet) => keywordMatches(bullet.text, item))
            )
            .map((experience) => `${Object.values(experience.titleVariants).find(Boolean) ?? "Role"} at ${experience.company}`),
          relatedProjectIds: visible.projects
            .filter((project) => keywordMatches(`${project.text} ${project.stack.join(" ")}`, item))
            .map((project) => project.id),
          relatedProjectLabels: visible.projects
            .filter((project) => keywordMatches(`${project.text} ${project.stack.join(" ")}`, item))
            .map((project) => project.name),
        },
        false
      );
      if (match) evidence.push({ ...match, strength: "related" });
    });
  });

  visible.education.forEach((entry) => {
    const text = [entry.degree, entry.field ?? "", entry.detail, entry.institution].filter(Boolean).join(" - ");
    const sourceKey = JSON.stringify([
      entry.degree, entry.field, entry.institution, entry.startYear, entry.endYear, entry.detail, entry.location,
    ]);
    const match = sourceMatches(
      keyword,
      text,
      {
        id: sourceId("education", sourceKey),
        sourceType: "education",
        sourceId: sourceKey,
        sourceLabel: `${entry.degree}${entry.institution ? `, ${entry.institution}` : ""}`,
      }
    );
    if (match) evidence.push(match);
  });

  visible.certifications.forEach((entry) => {
    const text = [entry.name, entry.issuer, entry.detail ?? ""].filter(Boolean).join(" - ");
    const sourceKey = JSON.stringify([entry.name, entry.issuer, entry.detail]);
    const match = sourceMatches(
      keyword,
      text,
      {
        id: sourceId("certification", sourceKey),
        sourceType: "certification",
        sourceId: sourceKey,
        sourceLabel: entry.name,
      }
    );
    if (match) evidence.push(match);
  });

  for (const claim of visible.confirmedSkillClaims ?? []) {
    const match = sourceMatches(
      keyword,
      evidenceForConfirmedSkillClaim(visible, claim),
      {
        id: sourceId("candidate-confirmation", `${claim.placementType}/${claim.placementId ?? ""}/${claim.keyword}`),
        sourceType: "candidate-confirmation",
        sourceId: `${claim.placementType}/${claim.placementId ?? ""}/${claim.keyword}`,
        sourceLabel: claim.placementLabel,
        relatedExperienceIds: claim.placementType === "experience" && claim.placementId ? [claim.placementId] : undefined,
        relatedProjectIds: claim.supportingProjectIds,
        relatedProjectLabels: visible.projects
          .filter((project) => claim.supportingProjectIds?.includes(project.id))
          .map((project) => project.name),
      },
      false
    );
    if (match) evidence.push(match);
  }

  for (const section of visible.customSections ?? []) {
    for (const entry of section.entries) {
      const text = Object.values(entry.values).filter(Boolean).join(" - ");
      const match = sourceMatches(
        keyword,
        text,
        {
          id: sourceId("custom-section", `${section.id}/${entry.id}`),
          sourceType: "custom-section",
          sourceId: `${section.id}/${entry.id}`,
          sourceLabel: section.title,
        }
      );
      if (match) evidence.push(match);
    }
  }

  for (const publication of visible.publicationsAndLeadership.publications) {
    const text = [publication.title, publication.venue, publication.detail].filter(Boolean).join(" - ");
    const match = sourceMatches(
      keyword,
      text,
      {
        id: sourceId("publication", publication.title),
        sourceType: "publication",
        sourceId: publication.title,
        sourceLabel: publication.title,
      }
    );
    if (match) evidence.push(match);
  }

  for (const leadership of visible.publicationsAndLeadership.leadership) {
    const text = [leadership.org, leadership.role, leadership.detail].filter(Boolean).join(" - ");
    const match = sourceMatches(
      keyword,
      text,
      {
        id: sourceId("leadership", `${leadership.org}/${leadership.role}`),
        sourceType: "leadership",
        sourceId: `${leadership.org}/${leadership.role}`,
        sourceLabel: `${leadership.role}, ${leadership.org}`,
      }
    );
    if (match) evidence.push(match);
  }

  const languages = visible.publicationsAndLeadership.languagesAndLicense;
  for (const language of languages.languages) {
    const text = `${language.name} ${language.level}`.trim();
    const match = sourceMatches(
      keyword,
      text,
      {
        id: sourceId("language", language.name),
        sourceType: "language",
        sourceId: language.name,
        sourceLabel: language.name,
      }
    );
    if (match) evidence.push(match);
  }

  for (const [domain, text] of Object.entries(visible.profile.summaryVariants)) {
    const match = sourceMatches(
      keyword,
      text,
      {
        id: sourceId("profile", `summary/${domain}`),
        sourceType: "profile",
        sourceId: `summary/${domain}`,
        sourceLabel: `Profile summary (${domain})`,
      }
    );
    if (match) evidence.push({ ...match, strength: "related" });
  }
  for (const [domain, text] of Object.entries(visible.profile.taglines)) {
    const match = sourceMatches(
      keyword,
      text,
      {
        id: sourceId("profile", `tagline/${domain}`),
        sourceType: "profile",
        sourceId: `tagline/${domain}`,
        sourceLabel: `Profile headline (${domain})`,
      }
    );
    if (match) evidence.push({ ...match, strength: "related" });
  }

  const unique = new Map<string, KnowledgeBaseEvidence>();
  for (const item of evidence) {
    const current = unique.get(item.id);
    if (!current || (current.strength === "related" && item.strength === "direct")) unique.set(item.id, item);
  }
  return [...unique.values()]
    .sort((a, b) => Number(b.strength === "direct") - Number(a.strength === "direct"))
    .slice(0, 8);
}

function assessRequirement(kb: KnowledgeBase, requirement: string, sourceTypes?: KnowledgeBaseEvidenceType[]): RequirementAssessment {
  const evidence = findKnowledgeBaseEvidence(kb, requirement).filter(
    (item) => !sourceTypes || sourceTypes.includes(item.sourceType)
  );
  const supportingTypes = sourceTypes ?? ["achievement", "project", "candidate-confirmation", "language"];
  const documentedEvidence = evidence.filter(
    (item) => item.strength === "direct" && supportingTypes.includes(item.sourceType)
  );
  const status: RequirementStatus = documentedEvidence.length > 0
    ? "matched"
    : evidence.length > 0
      ? "partial"
      : "missing";
  return { requirement, status, evidence };
}

function dateToMonth(value: string, endOfYear = false): number | null {
  const match = value.trim().match(/^(\d{4})(?:-(\d{1,2}))?$/);
  if (!match) return null;
  const year = Number(match[1]);
  const month = Math.min(12, Math.max(1, Number(match[2] ?? (endOfYear ? "12" : "1"))));
  return year * 12 + month - 1;
}

function experienceDuration(kb: KnowledgeBase): { months: number; evidence: KnowledgeBaseEvidence[] } {
  const intervals = kb.experience
    .map((entry) => {
      const start = dateToMonth(entry.startDate);
      const end = entry.endDate === null
        ? new Date().getFullYear() * 12 + new Date().getMonth()
        : dateToMonth(entry.endDate, true);
      return start === null || end === null || end < start ? null : { start, end, entry };
    })
    .filter((item): item is NonNullable<typeof item> => item !== null)
    .sort((a, b) => a.start - b.start);
  let months = 0;
  let currentStart: number | null = null;
  let currentEnd: number | null = null;
  for (const interval of intervals) {
    if (currentStart === null || currentEnd === null || interval.start > currentEnd + 1) {
      if (currentStart !== null && currentEnd !== null) months += currentEnd - currentStart + 1;
      currentStart = interval.start;
      currentEnd = interval.end;
    } else {
      currentEnd = Math.max(currentEnd, interval.end);
    }
  }
  if (currentStart !== null && currentEnd !== null) months += currentEnd - currentStart + 1;
  const evidence = intervals.map(({ entry }) => ({
    id: sourceId("experience", `years/${entry.id}`),
    keyword: "years of experience",
    sourceType: "experience" as const,
    sourceId: entry.id,
    sourceLabel: `${Object.values(entry.titleVariants).find(Boolean) ?? "Role"} at ${entry.company}`,
    text: `${entry.startDate} - ${entry.endDateLabel}`,
    strength: "direct" as const,
    relatedExperienceIds: [entry.id],
  }));
  return { months, evidence };
}

export function buildRequirementGapAnalysis(kb: KnowledgeBase, jd: JDAnalysis): JDGapAnalysis {
  const visible = visibleKnowledgeBase(kb);
  const candidateAssessments = new Map(
    (verifiedCandidateKeywordAssessments(visible, jd) ?? []).map((assessment) => [
      canonicalJdKeywordKey(assessment.keyword),
      assessment,
    ])
  );
  const assessSkill = (requirement: string): RequirementAssessment => {
    const assessment = candidateAssessments.get(canonicalJdKeywordKey(requirement));
    if (assessment) {
      return {
        requirement,
        status:
          assessment.status === "have"
            ? "matched"
            : assessment.status === "partial"
              ? "partial"
              : assessment.status === "unverified"
                ? "unverified"
                : "missing",
        evidence: assessment.evidence.map((item, index) => ({
          id: `candidate-assessment:${item.sourceId}:${index}`,
          keyword: requirement,
          sourceType: item.sourceType,
          sourceId: item.sourceId,
          sourceLabel: item.sourceLabel,
          text: item.quote,
          strength: assessment.status === "have" ? "direct" : "related",
        })),
      };
    }
    return assessRequirement(visible, requirement);
  };
  const years = jd.yearsExperienceRequired && jd.yearsExperienceRequired > 0
    ? (() => {
        const duration = experienceDuration(visible);
        const estimatedYears = Math.round((duration.months / 12) * 10) / 10;
        const status: RequirementStatus = duration.months >= jd.yearsExperienceRequired * 12
          ? "matched"
          : duration.months > 0
            ? "partial"
            : "missing";
        const assessment: ExperienceYearsAssessment = {
          requiredYears: jd.yearsExperienceRequired,
          estimatedYears,
          status,
          evidence: duration.evidence,
        };
        return assessment;
      })()
    : null;

  return {
    requiredSkills: uniqueJdKeywords(jd.requiredSkills).filter(isAtsAlignmentKeyword).map(assessSkill),
    preferredSkills: uniqueJdKeywords(jd.preferredSkills).filter(isAtsAlignmentKeyword).map(assessSkill),
    responsibilities: [],
    yearsExperience: years,
    education: (jd.educationRequirements ?? []).map((item) =>
      assessRequirement(visible, item, ["education"])
    ),
    certifications: (jd.certificationRequirements ?? []).map((item) =>
      assessRequirement(visible, item, ["certification"])
    ),
  };
}

export function evidenceByJdKeyword(
  kb: KnowledgeBase,
  jd: JDAnalysis
): Record<string, KnowledgeBaseEvidence[]> {
  return Object.fromEntries(
    uniqueJdKeywords([...atsAlignmentKeywords(jd), ...jd.preferredSkills.filter(isAtsAlignmentKeyword)]).map((keyword) => [
      keyword,
      findKnowledgeBaseEvidence(kb, keyword),
    ])
  );
}

function formatExperienceDate(startDate: string, endDate: string | null, endDateLabel: string): string {
  const format = (value: string) => {
    const [year, month] = value.split("-");
    const monthName = month
      ? ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"][Number(month) - 1]
      : undefined;
    return monthName ? `${monthName} ${year}` : year;
  };
  const start = startDate ? format(startDate) : "";
  const end = endDate === null ? endDateLabel || "Present" : format(endDate);
  return [start, end].filter(Boolean).join(" - ");
}

export interface ApprovedEvidenceSelection {
  id: string;
  keyword: string;
}

export function addApprovedEvidenceToResume(
  resume: ResolvedResume,
  kb: KnowledgeBase,
  selections: ApprovedEvidenceSelection[]
): { resolvedResume: ResolvedResume; applied: string[] } {
  const visible = visibleKnowledgeBase(kb);
  const next = structuredClone(resume);
  const applied = new Set<string>();
  const references = new Map(
    (next.evidenceReferences ?? []).map((reference) => [`${reference.id}|${reference.keyword}`, reference])
  );

  for (const selection of selections) {
    const evidence = findKnowledgeBaseEvidence(visible, selection.keyword).find(
      (item) =>
        item.id === selection.id &&
        (item.strength === "direct" || (item.sourceType === "skill" && item.strength === "related"))
    );
    if (!evidence) throw new Error("The selected Knowledge Base evidence changed. Review the evidence again.");

    if (evidence.sourceType === "achievement") {
      const [experienceId, bulletId] = evidence.sourceId.split("/");
      const entry = visible.experience.find((item) => item.id === experienceId);
      const bullet = entry?.bullets.find((item) => item.id === bulletId);
      if (!entry || !bullet) throw new Error("The selected experience evidence no longer exists.");
      const existing = next.experience.find(
        (item) => item.company === entry.company && item.dateRange === formatExperienceDate(entry.startDate, entry.endDate, entry.endDateLabel)
      );
      if (existing) {
        if (!existing.bullets.includes(bullet.text)) existing.bullets.push(bullet.text);
      } else {
        next.experience.push({
          title: Object.values(entry.titleVariants).find(Boolean) ?? "Role",
          company: entry.company,
          location: entry.location,
          dateRange: formatExperienceDate(entry.startDate, entry.endDate, entry.endDateLabel),
          contextLine: entry.contextLine,
          bullets: [bullet.text],
        });
      }
    } else if (evidence.sourceType === "project") {
      const project = visible.projects.find((item) => item.id === evidence.sourceId);
      if (!project) throw new Error("The selected project evidence no longer exists.");
      if (!next.projects.some((item) => item.name === project.name && item.text === project.text)) {
        next.projects.push({
          name: project.name,
          subtitle: project.subtitle,
          stack: project.stack.join(", "),
          text: project.text,
        });
      }
    } else if (evidence.sourceType === "skill") {
      const sourceParts = parseStableSourceParts(evidence.sourceId);
      const categoryName = sourceParts?.[0];
      const itemName = sourceParts?.[1];
      const category = typeof categoryName === "string"
        ? visible.skills.find((entry) => entry.category === categoryName)
        : undefined;
      const item = typeof itemName === "string"
        ? category?.items.find((entry) => entry === itemName)
        : undefined;
      if (!category || !item) throw new Error("The selected skill evidence no longer exists.");
      const line = next.skills.find((skill) => skill.category === category.category);
      if (line) {
        const items = line.items.split(/,\s*/).filter(Boolean);
        if (!items.some((existing) => existing.toLowerCase() === item.toLowerCase())) {
          line.items = [...items, item].join(", ");
        }
      } else {
        next.skills.push({ category: category.category, items: item });
      }
    } else if (evidence.sourceType === "education") {
      const [degree, field, institution, startYear, endYear, detail, location] =
        parseStableSourceParts(evidence.sourceId) ?? [];
      const entry = visible.education.find((item) =>
        item.degree === degree &&
        item.field === field &&
        item.institution === institution &&
        item.startYear === startYear &&
        item.endYear === endYear &&
        item.detail === detail &&
        item.location === location
      );
      if (!entry) throw new Error("The selected education evidence no longer exists.");
      if (!next.education.some((item) => item.degree === entry.degree && item.institution === entry.institution)) {
        next.education.push({
          degree: entry.degree,
          field: entry.field,
          detail: entry.detail,
          institution: entry.institution,
          location: entry.location,
          dateRange: [entry.startYear, entry.endYear].filter((year) => year > 0).join(" - "),
        });
      }
    } else if (evidence.sourceType === "certification") {
      const [name, issuer, detail] = parseStableSourceParts(evidence.sourceId) ?? [];
      const certification = visible.certifications.find(
        (item) => item.name === name && item.issuer === issuer && item.detail === detail
      );
      if (!certification) throw new Error("The selected certification evidence no longer exists.");
      if (!next.certifications.some((item) => item.name === certification.name && item.issuer === certification.issuer)) {
        next.certifications.push(certification);
      }
    } else {
      throw new Error("This evidence type cannot be added to a resume.");
    }
    const reference: ResumeEvidenceReference = { ...evidence, approvedAt: new Date().toISOString() };
    references.set(`${reference.id}|${reference.keyword}`, reference);
    applied.add(selection.keyword);
  }

  next.evidenceReferences = [...references.values()];
  return { resolvedResume: next, applied: [...applied] };
}
