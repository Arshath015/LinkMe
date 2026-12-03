import type { GenerationRecord } from "@/lib/types";

export interface ApplicationPrefill {
  company: string;
  jobTitle: string;
  jobDescription: string;
}

export function applicationPrefillFromResume(
  record: Pick<GenerationRecord, "company" | "jobTitle" | "jdRawText" | "jdAnalysis">
): ApplicationPrefill {
  return {
    company: record.company.trim() || record.jdAnalysis.company.trim(),
    jobTitle: record.jobTitle.trim() || record.jdAnalysis.jobTitle.trim(),
    jobDescription: record.jdRawText,
  };
}
