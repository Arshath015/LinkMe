import "server-only";
import { computeAtsScore } from "@/lib/matching/ats-score";
import { topUpSkillsFromKnowledgeBase } from "@/lib/matching/claim";
import { reconcileResolvedProjects } from "@/lib/matching/select-content";
import { getKnowledgeBase, getProfilePhoto } from "@/lib/knowledge-base";
import { CoverLetterDocument } from "@/lib/pdf/templates/CoverLetterDocument";
import { renderPdfBuffer } from "@/lib/pdf/render";
import { fitResumeToPageLimit, MAX_RESUME_PAGES } from "@/lib/pdf/fit";
import { buildResumeDocx } from "@/lib/docx/resumeDocx";
import { buildCoverLetterDocx } from "@/lib/docx/coverLetterDocx";
import { renderDocxBuffer } from "@/lib/docx/render";
import { normalizeResolvedResume } from "@/lib/resume/normalize";
import {
  archiveGenerationVersion,
  generationContentChanged,
  getGeneration,
  saveGeneration,
  saveFile,
} from "@/lib/store";
import { RESUME_DOCUMENT_VERSION, type GenerationRecord, type ResolvedResume } from "@/lib/types";
import type { ResumeTrack } from "@/lib/knowledge-base/types";
import type { UserDataScope } from "@/lib/store";
import { applyKnowledgeBaseVisibilityToResume, visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import type { ConfirmedKeywordPlacementGroup } from "@/lib/types";

export interface RerenderInput {
  id: string;
  resolvedResume: ResolvedResume;
  coverLetterParagraphs: string[];
  confirmedKeywords?: string[];
  confirmedKeywordPlacements?: ConfirmedKeywordPlacementGroup[];
  dataScope?: UserDataScope;
}

/**
 * Re-renders PDF/DOCX after the candidate manually edits the resume text or
 * cover letter paragraphs in the preview screen. No Groq call here. If the
 * candidate did not edit the Skills section, restore JD-relevant skills already
 * supported by the knowledge base before rendering. The cover letter is only
 * re-rendered if this generation actually has one.
 */
export async function rerenderGeneration(input: RerenderInput): Promise<GenerationRecord> {
  const dataScope = input.dataScope ?? "legacy";
  const existing = await getGeneration(input.id, dataScope);
  if (!existing) throw new Error("Generation not found.");

  const track: ResumeTrack = existing.track ?? input.resolvedResume.track ?? "core-ai";
  const fallback = {
    format: existing.format,
    track,
    domain: existing.domain,
    tagline: existing.resumeContent?.tagline,
    summary: existing.resumeContent?.summary,
  };
  const existingResume = normalizeResolvedResume(existing.resolvedResume, fallback);
  const inputResume = normalizeResolvedResume(input.resolvedResume, fallback);
  const kb = await getKnowledgeBase(track, dataScope);
  const visibleInputResume = applyKnowledgeBaseVisibilityToResume(inputResume, kb);
  const ref = kb.coverLetterReference;
  const { coverLetterParagraphs } = input;

  // Manual edits can push the resume past two pages just as easily as a
  // generation can, so the same limit is enforced here. The saved record
  // holds the fitted text, so the editor shows what is actually on the page.
  const skillsWereEdited =
    JSON.stringify(visibleInputResume.skills) !== JSON.stringify(existingResume.skills);
  const skillsAdjustedResume = skillsWereEdited
    ? visibleInputResume
    : topUpSkillsFromKnowledgeBase(visibleInputResume, existing.jdAnalysis, kb);
  const resumeToRender = reconcileResolvedProjects(
    skillsAdjustedResume,
    visibleKnowledgeBase(kb).projects,
    existing.jdAnalysis
  );
  const profilePhoto = resumeToRender.format === "gulf" ? await getProfilePhoto(dataScope) : null;
  const fitted = await fitResumeToPageLimit(resumeToRender, profilePhoto ?? undefined);
  if (fitted.pages > MAX_RESUME_PAGES) {
    throw new Error(
      `This resume still needs ${fitted.pages} pages after compact formatting. Shorten text in Edit Content to keep it to two pages. No experience or project content was removed.`
    );
  }
  const resolvedResume = { ...fitted.resume, track };

  const { score, missingKeywords } = computeAtsScore(resolvedResume, existing.jdAnalysis);

  const updated: GenerationRecord = {
    ...existing,
    resumeDocumentVersion: RESUME_DOCUMENT_VERSION,
    track,
    resolvedResume,
    coverLetterParagraphs: existing.hasCoverLetter ? coverLetterParagraphs : [],
    atsScore: score,
    missingKeywords,
    confirmedKeywords: [
      ...new Map(
        [...(existing.confirmedKeywords ?? []), ...(input.confirmedKeywords ?? [])].map((keyword) => [
          keyword.toLowerCase(),
          keyword,
        ])
      ).values(),
    ],
    ...(input.confirmedKeywordPlacements
      ? {
          confirmedKeywordPlacements: [
            ...new Map(
              [
                ...(existing.confirmedKeywordPlacements ?? []),
                ...input.confirmedKeywordPlacements,
              ].map((group) => [
                group.keywords.map((keyword) => keyword.toLowerCase()).sort().join("|"),
                group,
              ])
            ).values(),
          ],
        }
      : {}),
  };

  if (generationContentChanged(existing, updated)) {
    await archiveGenerationVersion(existing, dataScope);
  }
  const writes: Promise<void>[] = [
    saveFile(input.id, "resume.pdf", fitted.pdf, dataScope),
    renderDocxBuffer(buildResumeDocx(resolvedResume, profilePhoto ?? undefined))
      .then((b) => Buffer.from(b))
      .then((b) => saveFile(input.id, "resume.docx", b, dataScope)),
  ];

  if (existing.hasCoverLetter) {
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
      ).then((b) => saveFile(input.id, "cover-letter.pdf", b, dataScope)),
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
        .then((b) => saveFile(input.id, "cover-letter.docx", b, dataScope))
    );
  }

  await Promise.all(writes);
  return saveGeneration(updated, dataScope);
}

/** Refresh legacy Gulf exports once so their saved files include current photo support. */
export async function ensureCurrentResumeFiles(
  record: GenerationRecord,
  dataScope: UserDataScope
): Promise<GenerationRecord> {
  const normalizedResume = normalizeResolvedResume(record.resolvedResume, {
    format: record.format,
    track: record.track,
    domain: record.domain,
    tagline: record.resumeContent?.tagline,
    summary: record.resumeContent?.summary,
  });
  const normalizedRecord = { ...record, resolvedResume: normalizedResume };
  const hasSavedGulfDetails = Boolean(
    record.resolvedResume &&
    typeof record.resolvedResume.gulfPersonalDetails === "object" &&
    record.resolvedResume.gulfPersonalDetails !== null
  );
  if (
    record.format !== "gulf" ||
    ((record.resumeDocumentVersion ?? 0) >= RESUME_DOCUMENT_VERSION && hasSavedGulfDetails)
  ) {
    return normalizedRecord;
  }

  const profilePhoto = await getProfilePhoto(dataScope);
  const fitted = await fitResumeToPageLimit(normalizedResume, profilePhoto ?? undefined);
  const track = record.track ?? normalizedResume.track ?? "core-ai";
  const resolvedResume = { ...fitted.resume, track };
  const { score, missingKeywords } = computeAtsScore(resolvedResume, record.jdAnalysis);
  const updated: GenerationRecord = {
    ...record,
    resumeDocumentVersion: RESUME_DOCUMENT_VERSION,
    track,
    resolvedResume,
    atsScore: score,
    missingKeywords,
  };

  await Promise.all([
    saveFile(record.id, "resume.pdf", fitted.pdf, dataScope),
    renderDocxBuffer(buildResumeDocx(resolvedResume, profilePhoto ?? undefined))
      .then((buffer) => Buffer.from(buffer))
      .then((buffer) => saveFile(record.id, "resume.docx", buffer, dataScope)),
  ]);
  return saveGeneration(updated, dataScope);
}
