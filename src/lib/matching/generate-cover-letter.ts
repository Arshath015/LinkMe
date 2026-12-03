import "server-only";
import { callGroqJSON } from "@/lib/groq/client";
import { getKnowledgeBase } from "@/lib/knowledge-base";
import type { JDAnalysis } from "@/lib/types";
import type { ResolvedResume } from "@/lib/resume/resolve";
import type { ResumeTrack } from "@/lib/knowledge-base/types";
import type { UserDataScope } from "@/lib/store";

interface CoverLetterResult {
  paragraphs: string[];
}

const SYSTEM_PROMPT = `You are writing a cover letter in the candidate's authentic voice, matching the tone and structure described by the REFERENCE STYLE NOTES and EXAMPLE LETTER below (direct, confident, first-person, concrete, no cliches like "I am writing to express my interest"). The example letter's specific facts and dates are illustrative of STYLE ONLY - never copy its specific claims, employer framing, or dates into the new letter; only ever state facts from the RESUME CONTENT provided for this job.

PUNCTUATION: Use plain, simple punctuation. No em dashes or en dashes - use a comma, period, or parentheses instead. Hyphens are fine for compound words (end-to-end, full-stack).

ABSOLUTE RULE - NO FABRICATION: Every fact, tool name, project name, and metric you use must come verbatim from the RESUME CONTENT provided below. Do not invent new numbers, employers, tools, or achievements. Do not claim skills/experience not present in the resume content. Choose which achievements to foreground based on relevance to the job description, and how to phrase the connective prose.

Structure: open with one punchy line about what the candidate does, then 1-2 paragraphs each centered on one real company/achievement from the resume content most relevant to this JD, optionally a short paragraph on working style, then a short closing paragraph.

CLOSING PARAGRAPH RULE: If the ADDITIONAL CANDIDATE INFORMATION below mentions availability, notice period, or start date, build the closing paragraph around that. Otherwise write a generic closing that invites a conversation WITHOUT inventing a notice period, start date, or employment status - never guess or reuse an old notice-period date as if it were current.

Do NOT include a salutation or sign-off line - those are added separately. Return 3-5 paragraphs total, under 280 words combined.

Respond with ONLY JSON: { "paragraphs": string[] }`;

/** Plain factual letter built only from resume content, for when the AI service is unavailable. */
function templateParagraphs(jd: JDAnalysis, resume: ResolvedResume): string[] {
  const role = jd.jobTitle || "this role";
  const latest = resume.experience[0];
  return [
    `I am applying for ${role}${jd.company ? ` at ${jd.company}` : ""}.`,
    latest ? `As ${latest.title} at ${latest.company}: ${latest.bullets.slice(0, 2).join(" ")}` : resume.summary,
    "I would welcome the chance to discuss how this experience fits your needs.",
  ].filter((paragraph) => paragraph.trim());
}

export async function generateCoverLetter(
  jd: JDAnalysis,
  resume: ResolvedResume,
  additionalInfo?: string,
  track: ResumeTrack = "core-ai",
  dataScope: UserDataScope = "legacy"
): Promise<CoverLetterResult> {
  const kb = await getKnowledgeBase(track, dataScope);
  const ref = kb.coverLetterReference;

  const resumeFacts = [
    `Summary: ${resume.summary}`,
    ...resume.experience.map(
      (e) => `${e.title} at ${e.company} (${e.dateRange}):\n` + e.bullets.map((b) => `  - ${b}`).join("\n")
    ),
    ...resume.projects.map((p) => `Project "${p.name}" (${p.stack}): ${p.text}`),
  ].join("\n\n");

  const userPrompt = `REFERENCE STYLE NOTES:
${ref.toneNotes.map((t) => `- ${t}`).join("\n")}

EXAMPLE LETTER (style/tone reference only - do not reuse its facts or dates):
${ref.referenceLetterFullText}

JOB DESCRIPTION:
Title: ${jd.jobTitle} at ${jd.company}
Responsibilities: ${jd.responsibilities.join("; ")}
Required skills: ${jd.requiredSkills.join(", ")}

RESUME CONTENT (already tailored and fact-checked - the only source of truth you may draw from):
${resumeFacts}

ADDITIONAL CANDIDATE INFORMATION: ${additionalInfo?.trim() ? `"${additionalInfo.trim()}"` : "(none provided - write a generic closing, do not invent a notice period or date)"}`;

  try {
    const result = await callGroqJSON<CoverLetterResult>({
      system: SYSTEM_PROMPT,
      user: userPrompt,
      temperature: 0.4,
      maxTokens: 1200,
    });
    const paragraphs = Array.isArray(result.paragraphs)
      ? result.paragraphs.filter((p) => typeof p === "string" && p.trim())
      : [];
    if (paragraphs.length > 0) return { paragraphs };
  } catch (error) {
    console.warn("cover letter fell back to a template", error instanceof Error ? error.message : error);
  }
  return { paragraphs: templateParagraphs(jd, resume) };
}
