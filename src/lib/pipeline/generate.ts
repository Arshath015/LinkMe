import "server-only";
import { v4 as uuidv4 } from "uuid";
import { analyzeJobDescription } from "@/lib/jd/analyze";
import { reconcileResolvedProjects, selectTailoredContent } from "@/lib/matching/select-content";
import { generateCoverLetter } from "@/lib/matching/generate-cover-letter";
import { computeAtsScore } from "@/lib/matching/ats-score";
import { resolveResume } from "@/lib/resume/resolve";
import { restructureResumeExperience } from "@/lib/resume/experience-structure.server";
import { getKnowledgeBase, getProfilePhoto } from "@/lib/knowledge-base";
import { visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import { CoverLetterDocument } from "@/lib/pdf/templates/CoverLetterDocument";
import { renderPdfBuffer } from "@/lib/pdf/render";
import { fitResumeToPageLimit, MAX_RESUME_PAGES } from "@/lib/pdf/fit";
import {
  ensureClaimedPlacements,
  ensureKeywordsOnResume,
  topUpSkillsFromKnowledgeBase,
} from "@/lib/matching/claim";
import { RESUME_DOCUMENT_VERSION, type JDAnalysis } from "@/lib/types";
import { buildResumeDocx } from "@/lib/docx/resumeDocx";
import { buildCoverLetterDocx } from "@/lib/docx/coverLetterDocx";
import { renderDocxBuffer } from "@/lib/docx/render";
import { saveGeneration, saveFile } from "@/lib/store";
import { ResumePageLimitError } from "@/lib/pipeline/generation-errors";
import {
  confirmedKeywordsFromPlacements,
  normalizeConfirmedKeywordPlacementGroups,
} from "@/lib/matching/claim-groups";
import type { ConfirmedKeywordPlacementGroup, GenerationRecord, ResumeFormat } from "@/lib/types";
import type { ResumeTrack } from "@/lib/knowledge-base/types";
import type { UserDataScope } from "@/lib/store";

export interface GenerateInput {
  jdText: string;
  format: ResumeFormat;
  track?: ResumeTrack;
  additionalInfo?: string;
  generateCoverLetter?: boolean;
  /** The analysis from the "check ATS alignment" step, so the job isn't analyzed twice. */
  jdAnalysis?: JDAnalysis;
  /** JD keywords the candidate confirmed real experience with for this job. */
  confirmedKeywords?: string[];
  /** Shared placement/context groups from the ATS keyword confirmation step. */
  confirmedKeywordPlacements?: ConfirmedKeywordPlacementGroup[];
  dataScope?: UserDataScope;
  deadlineAt?: number;
}

export interface GenerateOutput {
  record: GenerationRecord;
  coverLetterParagraphs: string[];
}

export const GENERATION_DEADLINE_BUDGET_MS = 240_000;

export async function runGenerationPipeline(input: GenerateInput): Promise<GenerateOutput> {
  const { jdText, format, additionalInfo, generateCoverLetter: wantsCoverLetter = false } = input;
  const track = input.track ?? "core-ai";
  const dataScope = input.dataScope ?? "legacy";
  const deadlineAt = input.deadlineAt ?? Date.now() + GENERATION_DEADLINE_BUDGET_MS;

  const confirmedKeywordPlacements = normalizeConfirmedKeywordPlacementGroups(
    input.confirmedKeywordPlacements
  );
  const confirmedKeywords = confirmedKeywordsFromPlacements(
    input.confirmedKeywords ?? [],
    confirmedKeywordPlacements
  );
  let jdAnalysis = input.jdAnalysis;
  if (!jdAnalysis) {
    const analysisKnowledgeBase = await getKnowledgeBase(track, dataScope);
    jdAnalysis = await analyzeJobDescription(jdText, visibleKnowledgeBase(analysisKnowledgeBase));
  }
  const selectedContent = await selectTailoredContent(
    jdAnalysis,
    format,
    additionalInfo,
    confirmedKeywords,
    track,
    dataScope
  );
  // Enforce the two-page limit on the real rendered PDF before anything else
  // uses the content, so the cover letter, ATS score, DOCX and saved record
  // all describe exactly what is on the page.
  // Selection is a model's judgement and can leave out a skill the job asks
  // for even though the knowledge base has it; put those back, then make
  // sure everything the candidate confirmed for this job is present.
  const kbNow = await getKnowledgeBase(track, dataScope);
  const resumeContent = ensureClaimedPlacements(selectedContent, confirmedKeywords, kbNow);
  const resolvedResume = await resolveResume(resumeContent, format, track, dataScope);
  const restructuredResume = await restructureResumeExperience(resolvedResume, { deadlineAt });
  const distinctProjects = reconcileResolvedProjects(
    restructuredResume,
    visibleKnowledgeBase(kbNow).projects,
    jdAnalysis
  );
  const selected = topUpSkillsFromKnowledgeBase(
    distinctProjects,
    jdAnalysis,
    kbNow
  );
  const withConfirmed = ensureKeywordsOnResume(selected, confirmedKeywords, kbNow);
  const profilePhoto = format === "gulf" ? await getProfilePhoto(dataScope) : null;
  const fitted = await fitResumeToPageLimit(withConfirmed, profilePhoto ?? undefined);
  if (fitted.pages > MAX_RESUME_PAGES) {
    throw new ResumePageLimitError();
  }
  const resolved = fitted.resume;

  const coverLetterParagraphs: string[] = wantsCoverLetter
    ? (await generateCoverLetter(jdAnalysis, resolved, additionalInfo, track, dataScope)).paragraphs
    : [];

  const { score, missingKeywords } = computeAtsScore(resolved, jdAnalysis);

  const kb = await getKnowledgeBase(track, dataScope);
  const ref = kb.coverLetterReference;

  const id = uuidv4();

  const writes: Promise<void>[] = [
    saveFile(id, "resume.pdf", fitted.pdf, dataScope),
    renderDocxBuffer(buildResumeDocx(resolved, profilePhoto ?? undefined))
      .then((b) => Buffer.from(b))
      .then((b) => saveFile(id, "resume.docx", b, dataScope)),
  ];

  if (wantsCoverLetter) {
    writes.push(
      renderPdfBuffer(
        CoverLetterDocument({
          name: kb.profile.name,
          contact: kb.profile.contact,
          salutation: ref.salutation,
          paragraphs: coverLetterParagraphs,
          closing: ref.closing,
          signOff: ref.signOff,
        })
      ).then((b) => saveFile(id, "cover-letter.pdf", b, dataScope)),
      renderDocxBuffer(
        buildCoverLetterDocx({
          name: kb.profile.name,
          contact: kb.profile.contact,
          salutation: ref.salutation,
          paragraphs: coverLetterParagraphs,
          closing: ref.closing,
          signOff: ref.signOff,
        })
      )
        .then((b) => Buffer.from(b))
        .then((b) => saveFile(id, "cover-letter.docx", b, dataScope))
    );
  }

  await Promise.all(writes);

  const record: GenerationRecord = {
    id,
    resumeDocumentVersion: RESUME_DOCUMENT_VERSION,
    ...(resolved.experience.some(
      (experience) =>
        experience.rewriteStatus === "preserved_original" ||
        experience.rewriteStatus === "partially_rewritten"
    )
      ? { generationOutcome: "RESUME_PARTIAL_FALLBACK" as const }
      : {}),
    createdAt: new Date().toISOString(),
    jobTitle: jdAnalysis.jobTitle || "Untitled role",
    company: jdAnalysis.company || "Unknown company",
    format,
    track,
    domain: resumeContent.domain,
    jdRawText: jdText,
    additionalInfo: additionalInfo ?? "",
    jdAnalysis,
    resumeContent,
    resolvedResume: resolved,
    hasCoverLetter: wantsCoverLetter,
    coverLetterParagraphs,
    atsScore: score,
    missingKeywords,
    confirmedKeywords: [...new Set(confirmedKeywords.map((keyword) => keyword.trim()).filter(Boolean))],
    ...(confirmedKeywordPlacements.length > 0 ? { confirmedKeywordPlacements } : {}),
  };

  const savedRecord = await saveGeneration(record, dataScope);

  return { record: savedRecord, coverLetterParagraphs };
}
