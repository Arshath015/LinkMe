export const ALL_KNOWLEDGE_BASES = "*";

export interface Profile {
  name: string;
  contact: {
    phone: string;
    email: string;
    linkedin: string;
    github: string;
    portfolio: string;
    portfolios?: { label: string; url: string }[];
  };
  location: { city: string; country: string };
  taglines: Record<string, string>;
  summaryVariants: Record<string, string>;
  gulf: {
    nationality: string;
    passportNo: string;
    maritalStatus: string;
    currentLocationLabel: string;
    availability: string;
    languages: { name: string; level: string }[];
    willingToRelocate: string;
    photoAsset: string;
  };
}

export interface EducationEntry {
  degree: string;
  field: string | null;
  detail: string;
  institution: string;
  location: string;
  startYear: number;
  endYear: number;
}

export interface Certification {
  name: string;
  issuer: string;
  detail: string | null;
}

export interface ExperienceBullet {
  id: string;
  tags: string[];
  text: string;
  variants: string[];
  metrics: string[];
}

/** How a piece of experience/project content was earned - purely organizational, doesn't affect resume generation. */
export type EntryCategory = "job" | "college-project" | "freelance" | "personal-project";

export interface ExperienceEntry {
  id: string;
  company: string;
  location: string;
  startDate: string;
  endDate: string | null;
  endDateLabel: string;
  titleVariants: Record<string, string>;
  contextLine?: string;
  bullets: ExperienceBullet[];
  /** Stable project IDs linked to this experience; mirrored by ProjectEntry.experienceIds. */
  linkedProjectIds?: string[];
  category?: EntryCategory;
  sourceUrl?: string;
}

export interface ProjectExperienceReference {
  experienceId?: string;
  company?: string;
  title?: string;
  startDate?: string;
  endDate?: string | null;
}

export interface ProjectEntry {
  id: string;
  name: string;
  subtitle?: string;
  experienceIds?: string[];
  /** Stable identity hints used to restore links if an experience ID changes. */
  experienceReferences?: ProjectExperienceReference[];
  stack: string[];
  tags: string[];
  text: string;
  variants: string[];
  category?: EntryCategory;
  sourceUrl?: string;
}

export interface SkillCategory {
  category: string;
  domains: string[];
  items: string[];
}

export interface Publication {
  title: string;
  venue: string;
  year: number;
  status: string;
  detail: string;
}

export interface Leadership {
  org: string;
  role: string;
  location: string;
  startYear: number;
  endYear: number;
  detail: string;
}

export interface PublicationsAndLeadership {
  publications: Publication[];
  leadership: Leadership[];
  languagesAndLicense: {
    languages: { name: string; level: string }[];
    drivingLicense: string;
  };
}

export type CustomSectionFieldType = "text" | "textarea" | "year" | "date" | "url";

export interface CustomSectionField {
  id: string;
  label: string;
  type: CustomSectionFieldType;
  placeholder: string;
  helpText: string;
  required: boolean;
}

export interface CustomSectionEntry {
  id: string;
  values: Record<string, string>;
}

export interface CustomKnowledgeBaseSection {
  id: string;
  title: string;
  description: string;
  fields: CustomSectionField[];
  entries: CustomSectionEntry[];
  includeInResume?: boolean;
}

export interface CoverLetterReference {
  salutation: string;
  closing: string;
  signOff: string;
  toneNotes: string[];
  referenceLetterFullText: string;
}

export interface KnowledgeBase {
  careerPath?: string;
  profile: Profile;
  education: EducationEntry[];
  certifications: Certification[];
  experience: ExperienceEntry[];
  projects: ProjectEntry[];
  skills: SkillCategory[];
  publicationsAndLeadership: PublicationsAndLeadership;
  customSections?: CustomKnowledgeBaseSection[];
  sectionVisibility?: Record<string, boolean>;
  suggestedSections?: string[];
  importedFromResumeAt?: string;
  experienceProjectExtractionFingerprints?: Record<string, string>;
  coverLetterReference: CoverLetterReference;
  confirmedSkillClaimGroups?: {
    id: string;
    evidence: string;
  }[];
  confirmedSkillClaims?: {
    keyword: string;
    evidence?: string;
    evidenceGroupId?: string;
    placementType: "experience" | "project" | "skills";
    placementId?: string;
    supportingProjectIds?: string[];
    placementLabel: string;
    verificationSource: "knowledge-base" | "candidate-clarification";
    verifiedAt: string;
  }[];
}

export type ResumeDomain =
  | "ai-engineer"
  | "automation-engineer"
  | "creative-engineer"
  | "ml-engineer"
  | "default"
  | "gulf";

export type ResumeFormat = "domestic" | "gulf";
export type ResumeTrack = string;

export function isResumeTrack(value: unknown): value is ResumeTrack {
  return typeof value === "string" && /^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(value) && value.length <= 64;
}

export interface KnowledgeBaseTrack {
  id: ResumeTrack;
  label: string;
  createdAt?: string;
  sourceTrackId?: ResumeTrack;
}
