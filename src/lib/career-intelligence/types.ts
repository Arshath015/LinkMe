import type {
  JDAnalysis,
  ResolvedEducation,
  ResolvedExperience,
  ResolvedProject,
  ResolvedResume,
  ResolvedSkillGroup,
  ResumeFormat,
} from "@/lib/types";
import type { ResumeTrack } from "@/lib/knowledge-base/types";

export const APPLICATION_STATUSES = [
  "Saved",
  "Applied",
  "Assessment",
  "Interview",
  "Offer",
  "Rejected",
  "Withdrawn",
] as const;

export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];

export const CAREER_EVENT_TYPES = [
  "status-change",
  "assessment",
  "interview",
  "offer",
  "rejection",
  "withdrawal",
  "note",
  "other",
] as const;

export type CareerEventType = (typeof CAREER_EVENT_TYPES)[number];

export interface SubmittedResumeSnapshot {
  generationId: string;
  versionNumber: number;
  savedAt: string;
  atsScore: number;
  format: ResumeFormat;
  track: ResumeTrack;
  domain: string;
  jobTitle: string;
  company: string;
  jobDescription: string;
  jdAnalysis: JDAnalysis;
  resumeContent: {
    summary: string;
    experience: ResolvedExperience[];
    education: ResolvedEducation[];
    skills: ResolvedSkillGroup[];
    projects: ResolvedProject[];
    certifications: ResolvedResume["certifications"];
  };
}

export interface CareerApplicationEvent {
  id: string;
  type: CareerEventType;
  occurredAt: string;
  title: string;
  details: string;
  statusFrom?: ApplicationStatus | null;
  statusTo?: ApplicationStatus;
}

export interface CareerApplication {
  id: string;
  company: string;
  jobTitle: string;
  jobDescription: string;
  applicationDate: string;
  source: string;
  applicationUrl: string;
  status: ApplicationStatus;
  notes: string;
  submittedResume: SubmittedResumeSnapshot;
  events: CareerApplicationEvent[];
  createdAt: string;
  updatedAt: string;
}

export interface CreateApplicationInput {
  company: string;
  jobTitle: string;
  jobDescription?: string;
  applicationDate: string;
  source?: string;
  applicationUrl?: string;
  status?: ApplicationStatus;
  notes?: string;
  generationId: string;
  versionNumber: number;
}

export interface UpdateApplicationInput {
  company?: string;
  jobTitle?: string;
  jobDescription?: string;
  applicationDate?: string;
  source?: string;
  applicationUrl?: string;
  status?: ApplicationStatus;
  notes?: string;
  statusOccurredAt?: string;
}

export interface CreateCareerEventInput {
  type: Exclude<CareerEventType, "status-change">;
  occurredAt: string;
  title: string;
  details?: string;
}

export interface CareerResumeOption {
  generationId: string;
  versionNumber: number;
  savedAt: string;
  jobTitle: string;
  company: string;
  format: ResumeFormat;
  track: ResumeTrack;
  domain: string;
  atsScore: number;
  current: boolean;
}

export interface CareerResumeOptionsResponse {
  resumeOptions: CareerResumeOption[];
  dismissedResumeIds: string[];
  dismissedCount: number;
}

export type CareerConfidence = "Low" | "Moderate" | "Higher";

export interface CareerRecommendation {
  id: string;
  category:
    | "data-quality"
    | "resume-pattern"
    | "skill-evidence"
    | "experience"
    | "job-category"
    | "ats-alignment";
  title: string;
  recommendation: string;
  evidence: string;
  confidence: CareerConfidence;
  sampleSize: number;
  caveat: string;
}

export interface MonthlyCareerActivity {
  month: string;
  label: string;
  applications: number;
  responses: number;
  interviews: number;
}

export interface MonthlyCareerPerformance {
  month: string;
  label: string;
  applications: number;
  responseRate: number;
  interviewRate: number;
}

export interface CareerAnalytics {
  totalApplications: number;
  submittedApplications: number;
  responseCount: number;
  interviewCount: number;
  rejectionCount: number;
  offers: number;
  responseRate: number;
  interviewRate: number;
  rejectionRate: number;
  statusDistribution: { status: ApplicationStatus; count: number }[];
  roleCategories: { category: string; count: number }[];
  activity: MonthlyCareerActivity[];
  performance: MonthlyCareerPerformance[];
  recommendations: CareerRecommendation[];
  metricsNote: string;
}
