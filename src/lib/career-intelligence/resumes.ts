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

export function dismissCareerResumeOption(
  dismissedKeys: readonly string[],
  option: CareerResumeReference
): string[] {
  const key = careerResumeKey(option);
  return dismissedKeys.includes(key) ? [...dismissedKeys] : [...dismissedKeys, key];
}

export function filterDismissedCareerResumeOptions(
  resumeOptions: readonly CareerResumeOption[],
  dismissedKeys: readonly string[]
): CareerResumeOption[] {
  const dismissed = new Set(dismissedKeys);
  return resumeOptions.filter((option) => !dismissed.has(careerResumeKey(option)));
}
