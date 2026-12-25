import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAccount } from "@/lib/session";
import {
  getGenerationVersion,
  listHistory,
  listGenerationVersions,
} from "@/lib/store";
import { listApplications } from "@/lib/career-intelligence/applications";
import {
  dismissResumeVersion,
  getDismissedResumeIds,
  isCareerResumeKey,
  restoreDismissedResumeVersions,
} from "@/lib/career-intelligence/resume-dismissals";
import { careerResumeKey } from "@/lib/career-intelligence/resumes";
import type { CareerResumeOption, CareerResumeOptionsResponse } from "@/lib/career-intelligence/types";

async function loadResumeOptions(scope: string): Promise<CareerResumeOptionsResponse> {
  const [history, dismissedResumeIds] = await Promise.all([
    listHistory(50, scope),
    getDismissedResumeIds(scope),
  ]);
  const options = await Promise.all(history.map(async (generation) => {
    const versions = await listGenerationVersions(generation.id, scope);
    return versions.map((version): CareerResumeOption => ({
      generationId: generation.id,
      versionNumber: version.versionNumber,
      savedAt: version.savedAt,
      jobTitle: version.jobTitle,
      company: version.company,
      format: version.format,
      track: version.track,
      domain: version.domain,
      atsScore: version.atsScore,
      current: version.current,
    }));
  }));
  const allOptions = options.flat().sort((a, b) => b.savedAt.localeCompare(a.savedAt));
  const dismissed = new Set(dismissedResumeIds);
  return {
    resumeOptions: allOptions.filter((option) => !dismissed.has(careerResumeKey(option))),
    dismissedResumeIds,
    dismissedCount: dismissedResumeIds.length,
  };
}

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    return NextResponse.json(await loadResumeOptions(account.dataScope));
  } catch (error) {
    console.error("[career-intelligence] Could not load saved resume versions.", {
      errorName: error instanceof Error ? error.name : "NonErrorThrow",
    });
    return NextResponse.json({ error: "Could not load saved resume versions." }, { status: 500 });
  }
}

export async function POST(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    const body: unknown = await req.json();
    if (!body || typeof body !== "object" || Array.isArray(body)) {
      return NextResponse.json({ error: "A resume dismissal action is required." }, { status: 400 });
    }
    const input = body as Record<string, unknown>;
    if (input.action === "restore") {
      await restoreDismissedResumeVersions(account.dataScope);
      return NextResponse.json(await loadResumeOptions(account.dataScope));
    }
    if (input.action !== "dismiss" || !isCareerResumeKey(input.resumeId)) {
      return NextResponse.json({ error: "Select a valid resume version to dismiss." }, { status: 400 });
    }

    const [generationId, rawVersion] = input.resumeId.split(":");
    const versionNumber = Number(rawVersion);
    const version = await getGenerationVersion(generationId, versionNumber, account.dataScope);
    if (!version) return NextResponse.json({ error: "The selected resume version was not found." }, { status: 404 });

    const applications = await listApplications(account.dataScope);
    const isLinked = applications.some(
      (application) =>
        application.submittedResume.generationId === generationId &&
        application.submittedResume.versionNumber === versionNumber
    );
    if (isLinked) {
      return NextResponse.json({ error: "A resume version linked to an application cannot be dismissed." }, { status: 409 });
    }

    await dismissResumeVersion(account.dataScope, input.resumeId);
    return NextResponse.json(await loadResumeOptions(account.dataScope));
  } catch (error) {
    console.error("[career-intelligence] Could not update dismissed resume versions.", {
      errorName: error instanceof Error ? error.name : "NonErrorThrow",
    });
    return NextResponse.json({ error: "Could not update dismissed resume versions." }, { status: 500 });
  }
}
