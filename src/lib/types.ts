// Shared data shapes used across JD analysis, content selection, resolution,
// and persistence. Kept in one neutral module (not tied to any DB library).
import type { ResumeTrack } from "@/lib/knowledge-base/types";

export interface JDAnalysis {
  jobTitle: string;
  company: string;
  location: string;
  isRemote: boolean;
  region: "domestic" | "gulf" | "other-international";
  responsibilities: string[];
  requiredSkills: string[];
  preferredSkills: string[];
  atsKeywords: string[];
  /** Legacy model field. Normalization clears it; inclusions derive from validated candidate assessments. */
  autoIncludedSkills?: string[];
  /** Candidate-specific evidence assessment produced alongside the JD analysis. */
  candidateKeywordAssessments?: CandidateKeywordAssessment[];
  seniorityLevel: string;
  summary: string;
  /** Optional for compatibility with saved analyses created before requirement extraction. */
  yearsExperienceRequired?: number | null;
  educationRequirements?: string[];
  certificationRequirements?: string[];
}

export type CandidateKeywordStatus = "have" | "partial" | "dont-have" | "unverified";
export type CandidateKeywordVerificationIssue =
  | "RATE_LIMITED"
  | "TRUNCATED"
  | "INVALID_CITATION"
  | "TIMEOUT"
  | "INCOMPLETE_OUTPUT"
  | "PROVIDER_ERROR";

export interface CandidateKeywordEvidence {
  sourceId: string;
  sourceType: KnowledgeBaseEvidenceType;
  sourceLabel: string;
  quote: string;
}

export interface CandidateKeywordAssessment {
  keyword: string;
  status: CandidateKeywordStatus;
  reason: string;
  evidence: CandidateKeywordEvidence[];
  verificationIssue?: CandidateKeywordVerificationIssue;
}

export type RequirementStatus = "matched" | "partial" | "missing" | "unverified";

export type KnowledgeBaseEvidenceType =
  | "experience"
  | "achievement"
  | "project"
  | "skill"
  | "education"
  | "certification"
  | "custom-section"
  | "profile"
  | "candidate-confirmation"
  | "publication"
  | "leadership"
  | "language";

export interface KnowledgeBaseEvidence {
  id: string;
  keyword: string;
  sourceType: KnowledgeBaseEvidenceType;
  sourceId: string;
  sourceLabel: string;
  text: string;
  strength: "direct" | "related";
  relatedExperienceIds?: string[];
  relatedProjectIds?: string[];
  relatedExperienceLabels?: string[];
  relatedProjectLabels?: string[];
}

export interface ResumeEvidenceReference extends KnowledgeBaseEvidence {
  approvedAt: string;
}

export interface RequirementAssessment {
  requirement: string;
  status: RequirementStatus;
  evidence: KnowledgeBaseEvidence[];
}

export interface ExperienceYearsAssessment {
  requiredYears: number;
  estimatedYears: number;
  status: RequirementStatus;
  evidence: KnowledgeBaseEvidence[];
}

export interface JDGapAnalysis {
  requiredSkills: RequirementAssessment[];
  preferredSkills: RequirementAssessment[];
  /** Kept for persisted response compatibility; job duties are not resume skill gaps. */
  responsibilities: RequirementAssessment[];
  yearsExperience: ExperienceYearsAssessment | null;
  education: RequirementAssessment[];
  certifications: RequirementAssessment[];
}

export const RESUME_DOCUMENT_VERSION = 1;

export type ResumeFormat = "domestic" | "gulf";

export type ExperienceRewriteStatus = "rewritten" | "partially_rewritten" | "preserved_original";

export interface ResolvedExperience {
  title: string;
  company: string;
  location: string;
  dateRange: string;
  contextLine?: string;
  bullets: string[];
  sourceExperienceId?: string;
  sourceBulletIds?: (string | null)[];
  rewriteStatus?: ExperienceRewriteStatus;
}

export interface ResolvedEducation {
  degree: string;
  field: string | null;
  detail: string;
  institution: string;
  location: string;
  dateRange: string;
}

export interface ResolvedSkillGroup {
  category: string;
  items: string;
  sourceCategory?: string;
}

export interface ResolvedProject {
  name: string;
  subtitle?: string;
  stack: string;
  text: string;
  sourceProjectId?: string;
}

export interface ResolvedCustomSection {
  id?: string;
  title: string;
  fields: { id: string; label: string }[];
  entries: Record<string, string>[];
}

export interface ResolvedResume {
  format: ResumeFormat;
  track?: ResumeTrack;
  domain: string;
  name: string;
  tagline: string;
  location?: string;
  contact: {
    phone: string;
    email: string;
    linkedin: string;
    github: string;
    portfolio: string;
    portfolios?: { label: string; url: string }[];
  };
  gulfPersonalDetails?: {
    nationality: string;
    passportNo: string;
    maritalStatus: string;
    currentLocationLabel: string;
    availability: string;
    languages: string;
    willingToRelocate: string;
  };
  photoAbsolutePath?: string;
  photoAsset?: string;
  summary: string;
  experience: ResolvedExperience[];
  education: ResolvedEducation[];
  skills: ResolvedSkillGroup[];
  projects: ResolvedProject[];
  certifications: { name: string; issuer: string; detail: string | null }[];
  customSections?: ResolvedCustomSection[];
  evidenceReferences?: ResumeEvidenceReference[];
  includePublications: boolean;
  includeLeadership: boolean;
}

export interface GenerationRecord {
  id: string;
  /** Monotonically increasing saved revision number; absent on legacy records. */
  versionNumber?: number;
  /** Timestamp of the latest meaningful saved revision. */
  updatedAt?: string;
  /** Version of the persisted resume PDF/DOCX rendering. */
  resumeDocumentVersion?: number;
  generationOutcome?: "RESUME_PARTIAL_FALLBACK";
  createdAt: string;
  jobTitle: string;
  company: string;
  format: ResumeFormat;
  track?: ResumeTrack;
  domain: string;
  jdRawText: string;
  additionalInfo: string;
  jdAnalysis: JDAnalysis;
  resumeContent: ResumeContent;
  resolvedResume: ResolvedResume;
  hasCoverLetter: boolean;
  coverLetterParagraphs: string[];
  atsScore: number;
  missingKeywords: string[];
  /** Keywords the candidate explicitly confirmed and placed before generation. */
  confirmedKeywords?: string[];
  /** Shared placement/context groups used to confirm keywords before generation. */
  confirmedKeywordPlacements?: ConfirmedKeywordPlacementGroup[];
}

export interface ConfirmedKeywordPlacementGroup {
  keywords: string[];
  /** All confirmed targets for this keyword group. Older records use the legacy fields below. */
  placements?: PlacementTarget[];
  placementType: "experience" | "project" | "skills";
  placementId?: string;
  supportingProjectIds?: string[];
  note?: string;
}

export type PlacementTarget =
  | { type: "experience"; experienceId: string; supportingProjectIds?: string[] }
  | { type: "project"; projectId: string }
  | { type: "skills" };

export type HistorySummary = Pick<
  GenerationRecord,
  "id" | "createdAt" | "jobTitle" | "company" | "format" | "track" | "domain" | "atsScore"
> & Pick<GenerationRecord, "versionNumber">;

export interface ResumeContent {
  domain: string;
  tagline: string;
  summary: string;
  selectedExperience: {
    experienceId: string;
    title: string;
    selectedBulletIds: string[];
    customBulletText?: Record<string, string>;
  }[];
  selectedProjectIds: string[];
  selectedSkillCategories: { category: string; items: string[] }[];
  includeCertifications: boolean;
  includePublications: boolean;
  includeLeadership: boolean;
  /** New bullets sourced only from the candidate's own "additional information" input for this generation - never model-invented. */
  extraBullets: { experienceId: string; text: string }[];
}
