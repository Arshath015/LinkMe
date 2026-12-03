import type {
  KnowledgeBaseEvidenceType,
  ResumeFormat,
  ResumeEvidenceReference,
  ResolvedResume,
} from "@/lib/types";
import type { ResumeTrack } from "@/lib/knowledge-base/types";

type ResumeFallback = {
  format: ResumeFormat;
  track?: ResumeTrack;
  domain?: string;
  tagline?: string;
  summary?: string;
};

type UnknownRecord = Record<string, unknown>;

function isRecord(value: unknown): value is UnknownRecord {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function record(value: unknown): UnknownRecord {
  return isRecord(value) ? value : {};
}

function records(value: unknown): UnknownRecord[] {
  return Array.isArray(value) ? value.filter(isRecord) : [];
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function optionalText(value: unknown): string | undefined {
  return typeof value === "string" ? value : undefined;
}

function strings(value: unknown): string[] {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

const evidenceTypes = new Set<KnowledgeBaseEvidenceType>([
  "experience", "achievement", "project", "skill", "education", "certification", "custom-section",
  "profile", "candidate-confirmation", "publication", "leadership", "language",
]);

function isKnowledgeBaseEvidenceType(value: unknown): value is KnowledgeBaseEvidenceType {
  return typeof value === "string" && evidenceTypes.has(value as KnowledgeBaseEvidenceType);
}

function normalizeEvidenceReferences(value: unknown): ResumeEvidenceReference[] {
  return records(value).flatMap((item) => {
    const sourceType = item.sourceType;
    if (
      typeof item.id !== "string" ||
      typeof item.keyword !== "string" ||
      !isKnowledgeBaseEvidenceType(sourceType) ||
      typeof item.sourceId !== "string" ||
      typeof item.sourceLabel !== "string" ||
      typeof item.text !== "string" ||
      (item.strength !== "direct" && item.strength !== "related") ||
      typeof item.approvedAt !== "string"
    ) {
      return [];
    }
    return [{
      id: item.id,
      keyword: item.keyword,
      sourceType,
      sourceId: item.sourceId,
      sourceLabel: item.sourceLabel,
      text: item.text,
      strength: item.strength,
      approvedAt: item.approvedAt,
      relatedExperienceIds: strings(item.relatedExperienceIds),
      relatedProjectIds: strings(item.relatedProjectIds),
      relatedExperienceLabels: strings(item.relatedExperienceLabels),
      relatedProjectLabels: strings(item.relatedProjectLabels),
    }];
  });
}

export function normalizeResolvedResume(value: unknown, fallback: ResumeFallback): ResolvedResume {
  if (!isRecord(value)) throw new Error("Saved resume content is invalid.");

  const contact = record(value.contact);
  const portfolios = Array.isArray(contact.portfolios)
    ? records(contact.portfolios).map((portfolio) => ({
        label: text(portfolio.label),
        url: text(portfolio.url),
      }))
    : undefined;
  const gulf = record(value.gulfPersonalDetails);

  return {
    format: fallback.format,
    track: fallback.track,
    domain: text(value.domain) || fallback.domain || "",
    name: text(value.name),
    tagline: optionalText(value.tagline) ?? fallback.tagline ?? "",
    location: optionalText(value.location),
    contact: {
      phone: text(contact.phone),
      email: text(contact.email),
      linkedin: text(contact.linkedin),
      github: text(contact.github),
      portfolio: text(contact.portfolio),
      portfolios,
    },
    gulfPersonalDetails: fallback.format === "gulf"
      ? {
          nationality: text(gulf.nationality),
          passportNo: text(gulf.passportNo),
          maritalStatus: text(gulf.maritalStatus),
          currentLocationLabel: text(gulf.currentLocationLabel),
          availability: text(gulf.availability),
          languages: text(gulf.languages),
          willingToRelocate: text(gulf.willingToRelocate),
        }
      : undefined,
    photoAbsolutePath: optionalText(value.photoAbsolutePath),
    photoAsset: optionalText(value.photoAsset),
    summary: optionalText(value.summary) ?? fallback.summary ?? "",
    experience: records(value.experience).map((entry) => ({
      title: text(entry.title),
      company: text(entry.company),
      location: text(entry.location),
      dateRange: text(entry.dateRange),
      contextLine: optionalText(entry.contextLine),
      bullets: strings(entry.bullets),
      sourceExperienceId: optionalText(entry.sourceExperienceId),
      sourceBulletIds: Array.isArray(entry.sourceBulletIds)
        ? entry.sourceBulletIds.map((id) => typeof id === "string" ? id : null)
        : undefined,
    })),
    education: records(value.education).map((entry) => ({
      degree: text(entry.degree),
      field: optionalText(entry.field) ?? null,
      detail: text(entry.detail),
      institution: text(entry.institution),
      location: text(entry.location),
      dateRange: text(entry.dateRange),
    })),
    skills: records(value.skills).map((entry) => ({
      category: text(entry.category),
      items: text(entry.items),
      sourceCategory: optionalText(entry.sourceCategory),
    })),
    projects: records(value.projects).map((entry) => ({
      name: text(entry.name),
      subtitle: optionalText(entry.subtitle),
      stack: text(entry.stack),
      text: text(entry.text),
      sourceProjectId: optionalText(entry.sourceProjectId),
    })),
    certifications: records(value.certifications).map((entry) => ({
      name: text(entry.name),
      issuer: text(entry.issuer),
      detail: optionalText(entry.detail) ?? null,
    })),
    customSections: records(value.customSections).map((section) => ({
      id: optionalText(section.id),
      title: text(section.title),
      fields: records(section.fields)
        .map((field) => ({ id: text(field.id), label: text(field.label) }))
        .filter((field) => field.id && field.label),
      entries: records(section.entries).map((entry) =>
        Object.fromEntries(Object.entries(entry).map(([key, item]) => [key, text(item)]))
      ),
    })),
    evidenceReferences: normalizeEvidenceReferences(value.evidenceReferences),
    includePublications: value.includePublications === true,
    includeLeadership: value.includeLeadership === true,
  };
}
