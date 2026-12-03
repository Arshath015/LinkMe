import { NextRequest, NextResponse } from "next/server";
import {
  getFile,
  getGeneration,
  getGenerationVersion,
  getGenerationVersionFile,
  type FileKind,
} from "@/lib/store";
import { getAuthenticatedAccount } from "@/lib/session";

const VALID_KINDS: FileKind[] = ["resume.pdf", "resume.docx", "cover-letter.pdf", "cover-letter.docx"];

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string; kind: string }> }) {
  const account = await getAuthenticatedAccount(_req);
  if (!account) return NextResponse.json({ error: "Authentication required." }, { status: 401 });
  const { id, kind } = await params;
  if (!VALID_KINDS.includes(kind as FileKind)) {
    return NextResponse.json({ error: "Invalid file kind." }, { status: 400 });
  }

  try {
    const requestedVersion = _req.nextUrl.searchParams.get("version");
    const versionNumber = requestedVersion === null ? null : Number(requestedVersion);
    if (
      requestedVersion !== null &&
      (!Number.isSafeInteger(versionNumber) || (versionNumber ?? 0) <= 0)
    ) {
      return NextResponse.json({ error: "Invalid resume version." }, { status: 400 });
    }
    const record = requestedVersion === null
      ? await getGeneration(id, account.dataScope)
      : (await getGenerationVersion(id, versionNumber!, account.dataScope))?.record ?? null;
    if (!record) return NextResponse.json({ error: "File not found." }, { status: 404 });
    const data = requestedVersion === null
      ? await getFile(id, kind as FileKind, account.dataScope)
      : await getGenerationVersionFile(id, versionNumber!, kind as FileKind, account.dataScope);
    if (!data?.length) {
      return NextResponse.json({ error: "The saved document is missing or empty." }, { status: 404 });
    }

    const [base, ext] = kind.split(".");
    const docLabel = base === "cover-letter" ? "cover_letter" : base;
    const roleName = typeof record.jobTitle === "string" ? record.jobTitle : "Role";
    const candidateName =
      typeof record.resolvedResume?.name === "string" ? record.resolvedResume.name : "";
    const role = roleName.trim().replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "") || "Role";
    const candidate = candidateName.trim().replace(/[^a-z0-9]+/gi, "_").replace(/^_+|_+$/g, "") || "Resume";
    const filename = `${candidate}_${docLabel}_${role}.${ext}`;
    const contentType = kind.endsWith(".pdf")
      ? "application/pdf"
      : "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

    const inline = _req.nextUrl.searchParams.get("inline") === "1";

    return new NextResponse(new Uint8Array(data), {
      headers: {
        "Content-Type": contentType,
        "Content-Disposition": `${inline ? "inline" : "attachment"}; filename="${filename}"`,
        "Cache-Control": "private, no-store",
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : "Could not load the saved document.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
