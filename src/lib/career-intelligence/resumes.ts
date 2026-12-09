import type {
  CareerResumeOption,
  SubmittedResumeSnapshot,
} from "@/lib/career-intelligence/types";

type CareerResumeReference = Pick<SubmittedResumeSnapshot, "generationId" | "versionNumber">;

export function careerResumeKey(resume: CareerResumeReference): string {
  return `${resume.generationId}:${resume.versionNumber}`;
}

export function unaddedCareerResumeOptions(
  resumeOptions: readonly CareerResumeOption[],
  linkedResumeVersions: readonly CareerResumeReference[]
): CareerResumeOption[] {
  const linkedResumeKeys = new Set(linkedResumeVersions.map(careerResumeKey));
  return resumeOptions.filter((option) => !linkedResumeKeys.has(careerResumeKey(option)));
}
