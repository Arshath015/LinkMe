import { NextRequest, NextResponse } from "next/server";
import { getAuthenticatedAccount } from "@/lib/session";
import { listHistory, listGenerationVersions } from "@/lib/store";
import type { CareerResumeOption } from "@/lib/career-intelligence/types";

export async function GET(req: NextRequest) {
  const account = await getAuthenticatedAccount(req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  try {
    const history = await listHistory(50, account.dataScope);
    const options = await Promise.all(history.map(async (generation) => {
      const versions = await listGenerationVersions(generation.id, account.dataScope);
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
    return NextResponse.json(options.flat().sort((a, b) => b.savedAt.localeCompare(a.savedAt)));
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load saved resume versions.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
