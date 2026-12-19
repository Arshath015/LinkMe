import { NextRequest, NextResponse } from "next/server";
import { analyzeJobDescription } from "@/lib/jd/analyze";
import { GroqAllKeysExhaustedError, GroqRequestError } from "@/lib/groq/client";
import { extractTextFromUpload } from "@/lib/jd/parseUpload";
import { getKnowledgeBase, hasKnowledgeBaseTrack, hasResumeContent, updateKnowledgeBase } from "@/lib/knowledge-base";
import { autoIncludedSkillKeywords, knowledgeBaseCoverage } from "@/lib/matching/claim";
import {
  experienceProjectExtractionFingerprint,
  experiencesNeedingProjectExtraction,
  extractExperienceProjects,
  mergeImportedProjects,
} from "@/lib/knowledge-base/import-resume";
import { isResumeTrack } from "@/lib/knowledge-base/types";
import { getAuthenticatedAccount } from "@/lib/session";
import { checkJobDescription, SuspiciousJobTextError } from "@/lib/safety/jd-guard";
import { rateLimit, TOO_MANY_REQUESTS } from "@/lib/rate-limit";
import { visibleKnowledgeBase } from "@/lib/knowledge-base/visibility";
import { buildRequirementGapAnalysis, evidenceByJdKeyword } from "@/lib/matching/evidence";
import { withSafeApiErrors } from "@/lib/api/safe-handler";

export const maxDuration = 300;
const ANALYSIS_BUDGET_MS = 240_000;

/**
 * Step 1 of generating a resume: analyze the job description and report how
 * much of it the knowledge base can already cover - BEFORE any resume is
 * written. The candidate can then confirm missing skills they really have, so
 * the resume only needs to be generated once.
 *
 * Returns the extracted JD text and analysis so step 2 (/api/generate) can
 * reuse them instead of analyzing the same job a second time.
 */
async function post(req: NextRequest) {
  const deadlineAt = Date.now() + ANALYSIS_BUDGET_MS;
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!rateLimit(`analyze:${account.id}`, 60, 60 * 60 * 1000)) {
    return NextResponse.json({ error: TOO_MANY_REQUESTS }, { status: 429 });
  }
  try {
    const form = await req.formData();
    const rawTrack = form.get("track");
    const track = rawTrack === null ? "core-ai" : rawTrack;
    if (!isResumeTrack(track) || !(await hasKnowledgeBaseTrack(account.dataScope, track))) {
      return NextResponse.json({ error: "Choose an available Knowledge Base type." }, { status: 400 });
    }
    const jdTextField = form.get("jdText");
    const jdFile = form.get("jdFile");

    let jdText = typeof jdTextField === "string" ? jdTextField.trim() : "";
    if (!jdText && jdFile instanceof File && jdFile.size > 0) {
      jdText = await extractTextFromUpload(jdFile);
    }
    if (!jdText || jdText.length < 40) {
      return NextResponse.json(
        { error: "Please paste a job description (or upload a file) with enough detail to analyze." },
        { status: 400 }
      );
    }

    const guard = checkJobDescription(jdText);
    if (!guard.ok) {
      return NextResponse.json({ error: guard.message, refused: guard.reason }, { status: 422 });
    }

    const kb = await getKnowledgeBase(track, account.dataScope);
    if (!hasResumeContent(kb)) {
      return NextResponse.json(
        { error: "Add at least one experience, project, skill, education entry, or other factual detail in your Knowledge Base before analyzing a job." },
        { status: 409 }
      );
    }
    let extractedProjects = 0;
    const eligibleKb = visibleKnowledgeBase(kb);
    const experiencesToExtract = eligibleKb.sectionVisibility?.projects === false
      ? []
      : experiencesNeedingProjectExtraction(eligibleKb);
    if (experiencesToExtract.length > 0) {
      // Optional enrichment: the analysis still works if the AI service is down.
      const extractionStartedAt = Date.now();
      try {
        const projects = await extractExperienceProjects(experiencesToExtract, kb.projects, { deadlineAt });
        extractedProjects = projects.length;
        kb.projects = mergeImportedProjects(kb.projects, projects);
        kb.experienceProjectExtractionFingerprints = {
          ...kb.experienceProjectExtractionFingerprints,
          ...Object.fromEntries(
            experiencesToExtract.map((experience) => [
              experience.id,
              experienceProjectExtractionFingerprint(experience),
            ])
          ),
        };
        await updateKnowledgeBase(kb, track, account.dataScope);
      } catch {
        console.warn("[analysis]", JSON.stringify({
          event: "project_extraction_skipped",
          elapsedMs: Date.now() - extractionStartedAt,
        }));
      }
    }

    const finalEligibleKb = visibleKnowledgeBase(kb);
    const jdAnalysis = await analyzeJobDescription(jdText, finalEligibleKb, { deadlineAt });
    return NextResponse.json({
      track,
      jdText,
      jdAnalysis,
      ...knowledgeBaseCoverage(finalEligibleKb, jdAnalysis),
      evidenceByKeyword: evidenceByJdKeyword(finalEligibleKb, jdAnalysis),
      gapAnalysis: buildRequirementGapAnalysis(finalEligibleKb, jdAnalysis),
      autoIncluded: autoIncludedSkillKeywords(finalEligibleKb, jdAnalysis),
      extractedProjects,
    });
  } catch (err) {
    if (err instanceof SuspiciousJobTextError) {
      return NextResponse.json({ error: err.message, refused: "injection" }, { status: 422 });
    }
    const message = err instanceof Error ? err.message : "Could not analyze the job description.";
    if (err instanceof GroqAllKeysExhaustedError) {
      return NextResponse.json({ error: message }, { status: 429 });
    }
    if (err instanceof GroqRequestError) {
      return NextResponse.json({ error: message }, { status: 503 });
    }
    return NextResponse.json({ error: message }, { status: 500 });
  }
}

export const POST = withSafeApiErrors("analyze", post);
