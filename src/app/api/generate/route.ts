import { NextRequest, NextResponse } from "next/server";
import { GENERATION_DEADLINE_BUDGET_MS, runGenerationPipeline } from "@/lib/pipeline/generate";
import { resumeGenerationFailure } from "@/lib/pipeline/generation-errors";
import { extractTextFromUpload } from "@/lib/jd/parseUpload";
import { getKnowledgeBase, hasKnowledgeBaseTrack, hasResumeContent } from "@/lib/knowledge-base";
import { findClaimEvidence } from "@/lib/matching/claim";
import {
  confirmedKeywordsFromPlacements,
  normalizeConfirmedKeywordPlacementGroups,
} from "@/lib/matching/claim-groups";
import type { JDAnalysis, ResumeFormat } from "@/lib/types";
import { isResumeTrack } from "@/lib/knowledge-base/types";
import type { ResumeTrack } from "@/lib/knowledge-base/types";
import { getAuthenticatedAccount } from "@/lib/session";
import { checkJobDescription, SuspiciousJobTextError } from "@/lib/safety/jd-guard";
import { rateLimit, TOO_MANY_REQUESTS } from "@/lib/rate-limit";
import { withSafeApiErrors } from "@/lib/api/safe-handler";

export const maxDuration = 300;

function parseJson<T>(value: FormDataEntryValue | null, isValid: (v: unknown) => boolean): T | null {
  if (typeof value !== "string" || !value) return null;
  try {
    const parsed = JSON.parse(value);
    return isValid(parsed) ? (parsed as T) : null;
  } catch {
    return null;
  }
}

function looksLikeAnalysis(v: unknown): boolean {
  const a = v as JDAnalysis | null;
  return (
    !!a &&
    typeof a.jobTitle === "string" &&
    Array.isArray(a.atsKeywords) &&
    Array.isArray(a.requiredSkills) &&
    Array.isArray(a.preferredSkills) &&
    Array.isArray(a.responsibilities)
  );
}

async function unsupportedConfirmedKeywords(
  keywords: string[],
  track: ResumeTrack,
  dataScope: string
): Promise<string[]> {
  let unsupported = keywords;
  for (let attempt = 0; attempt < 4; attempt++) {
    const kb = await getKnowledgeBase(track, dataScope);
    unsupported = keywords.filter(
      (keyword) => !findClaimEvidence(kb, keyword, { type: "general" }).supported
    );
    if (unsupported.length === 0 || attempt === 3) return unsupported;
    await new Promise((resolve) => setTimeout(resolve, 250 * (attempt + 1)));
  }
  return unsupported;
}

async function post(req: NextRequest) {
  const startedAt = Date.now();
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  if (!rateLimit(`generate:${account.id}`, 30, 60 * 60 * 1000)) {
    return NextResponse.json({ error: TOO_MANY_REQUESTS }, { status: 429 });
  }
  try {
    const form = await req.formData();
    const format = form.get("format");
    if (format !== "domestic" && format !== "gulf") {
      return NextResponse.json({ error: "format must be 'domestic' or 'gulf'." }, { status: 400 });
    }
    const rawTrack = form.get("track");
    const track = rawTrack === null ? "core-ai" : rawTrack;
    if (!isResumeTrack(track) || !(await hasKnowledgeBaseTrack(account.dataScope, track))) {
      return NextResponse.json({ error: "Choose an available Knowledge Base type." }, { status: 400 });
    }
    const knowledgeBase = await getKnowledgeBase(track, account.dataScope);
    if (!hasResumeContent(knowledgeBase)) {
      return NextResponse.json(
        { error: "Add factual details to your Knowledge Base before generating a resume." },
        { status: 409 }
      );
    }

    const jdTextField = form.get("jdText");
    const jdFile = form.get("jdFile");
    const additionalInfo = form.get("additionalInfo");
    const wantsCoverLetter = form.get("generateCoverLetter") === "true";

    // Optional, from the "check ATS alignment" step: the analysis already
    // made for this job, and the keywords the candidate confirmed.
    const jdAnalysis = parseJson<JDAnalysis>(form.get("jdAnalysis"), looksLikeAnalysis);
    const analysisTrack = form.get("analysisTrack");
    if (jdAnalysis && analysisTrack !== null && analysisTrack !== track) {
      return NextResponse.json(
        { error: "The ATS analysis was created for a different resume type. Analyze the job again." },
        { status: 409 }
      );
    }
    const submittedKeywords = (parseJson<unknown[]>(form.get("confirmedKeywords"), Array.isArray) ?? [])
      .filter((k): k is string => typeof k === "string" && k.trim().length > 0 && k.length <= 80)
      .slice(0, 40);
    const submittedPlacements = normalizeConfirmedKeywordPlacementGroups(
      parseJson<unknown[]>(form.get("confirmedKeywordPlacements"), Array.isArray) ?? []
    );
    const confirmedKeywords = confirmedKeywordsFromPlacements(submittedKeywords, submittedPlacements).slice(0, 40);
    const confirmedKeywordPlacements = normalizeConfirmedKeywordPlacementGroups(
      submittedPlacements,
      confirmedKeywords
    ).filter((group) => {
      if (group.placementType === "skills") return true;
      if (group.placementType === "project") {
        return knowledgeBase.projects.some((project) => project.id === group.placementId);
      }
      const experience = knowledgeBase.experience.find((entry) => entry.id === group.placementId);
      return Boolean(
        experience &&
          (group.supportingProjectIds ?? []).every((projectId) =>
            knowledgeBase.projects.some(
              (project) => project.id === projectId && project.experienceIds?.includes(experience.id)
            )
          )
      );
    });
    if (confirmedKeywords.length > 0) {
      const unsupported = await unsupportedConfirmedKeywords(confirmedKeywords, track, account.dataScope);
      if (unsupported.length > 0) {
        return NextResponse.json(
          {
            error: `The saved Knowledge Base does not yet show support for ${unsupported.join(", ")}. Reconfirm those placements, then retry.`,
          },
          { status: 409 }
        );
      }
    }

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

    const result = await runGenerationPipeline({
      jdText,
      format: format as ResumeFormat,
      track,
      additionalInfo: typeof additionalInfo === "string" ? additionalInfo : undefined,
      generateCoverLetter: wantsCoverLetter,
      jdAnalysis: jdAnalysis ?? undefined,
      confirmedKeywords,
      confirmedKeywordPlacements,
      dataScope: account.dataScope,
      deadlineAt: Date.now() + GENERATION_DEADLINE_BUDGET_MS,
    });

    return NextResponse.json(result.record);
  } catch (err) {
    if (err instanceof SuspiciousJobTextError) {
      return NextResponse.json({ error: err.message, refused: "injection" }, { status: 422 });
    }
    const failure = resumeGenerationFailure(err);
    console.error("[generate]", JSON.stringify({
      event: "resume_generation_failed",
      code: failure.code,
      elapsedMs: Date.now() - startedAt,
      ...failure.diagnostics,
    }));
    return NextResponse.json(
      { error: failure.message, code: failure.code },
      {
        status: failure.status,
        headers: failure.retryAfterSeconds
          ? { "Retry-After": String(failure.retryAfterSeconds) }
          : undefined,
      }
    );
  }
}

export const POST = withSafeApiErrors("generate", post);
