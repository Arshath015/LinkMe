import { NextRequest, NextResponse } from "next/server";
import { randomUUID } from "node:crypto";
import { AccountAlreadyExistsError, createAccount, emailHash } from "@/lib/accounts";
import { createSessionToken, SESSION_COOKIE_NAME, SESSION_DURATION_MS } from "@/lib/auth";
import { env } from "@/lib/env.server";
import { extractTextFromUpload } from "@/lib/jd/parseUpload";
import { createEmptyKnowledgeBase, renameKnowledgeBaseTrack, updateKnowledgeBase } from "@/lib/knowledge-base";
import { importResumeKnowledgeBase } from "@/lib/knowledge-base/import-resume";
import { hasValidPasswordLength } from "@/lib/password-policy";
import { clientIp, rateLimit, TOO_MANY_REQUESTS } from "@/lib/rate-limit";

export const maxDuration = 300;

const MAX_RESUME_BYTES = 4 * 1024 * 1024;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export async function POST(req: NextRequest) {
  if (
    process.env.NODE_ENV === "production" &&
    (!env.blobToken || !env.legacyOwnerEmail || !process.env.AUTH_SECRET)
  ) {
    return NextResponse.json(
      {
        error: "Account storage is not configured. Add a private Vercel Blob store, AUTH_SECRET, and LEGACY_OWNER_EMAIL before accepting signups.",
      },
      { status: 503 }
    );
  }

  if (!rateLimit(`signup:${clientIp(req.headers)}`, 10, 60 * 60 * 1000)) {
    return NextResponse.json({ error: TOO_MANY_REQUESTS }, { status: 429 });
  }

  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Signup form data could not be read." }, { status: 400 });
  }

  const fullName = form.get("fullName");
  const email = form.get("email");
  const password = form.get("password");
  const confirmPassword = form.get("confirmPassword");
  const uploaded = form.get("resume");

  if (
    typeof fullName !== "string" ||
    !fullName.trim() ||
    fullName.trim().length > 120 ||
    typeof email !== "string" ||
    !EMAIL_PATTERN.test(email.trim()) ||
    email.trim().length > 254 ||
    typeof password !== "string" ||
    !hasValidPasswordLength(password) ||
    typeof confirmPassword !== "string" ||
    password !== confirmPassword
  ) {
    return NextResponse.json(
      { error: "Enter a valid name and email, use a password of at least 8 characters, and make both passwords match." },
      { status: 400 }
    );
  }

  const legacyOwnerEmail = env.blobToken ? env.legacyOwnerEmail : "";
  const isLegacyOwner = Boolean(legacyOwnerEmail && email.trim().toLowerCase() === legacyOwnerEmail);
  if (isLegacyOwner && uploaded instanceof File && uploaded.size > 0) {
    return NextResponse.json(
      { error: "Your existing Knowledge Base will be preserved. Remove the resume upload to avoid replacing it." },
      { status: 400 }
    );
  }

  if (uploaded !== null && !(uploaded instanceof File)) {
    return NextResponse.json({ error: "Resume must be uploaded as a file." }, { status: 400 });
  }
  if (uploaded instanceof File && uploaded.size > MAX_RESUME_BYTES) {
    return NextResponse.json({ error: "Resume files must be 4 MB or smaller." }, { status: 413 });
  }

  let knowledgeBase = createEmptyKnowledgeBase(fullName.trim(), email.trim().toLowerCase());
  const resumeImported = uploaded instanceof File && uploaded.size > 0;
  if (resumeImported) {
    try {
      const resumeText = await extractTextFromUpload(uploaded, { parseHyperlinks: true });
      knowledgeBase = await importResumeKnowledgeBase(resumeText, fullName.trim(), email.trim().toLowerCase());
    } catch (error) {
      const message = error instanceof Error ? error.message : "Could not import that resume.";
      return NextResponse.json({ error: message }, { status: 422 });
    }
  }

  try {
    const id = randomUUID();
    const dataScope = isLegacyOwner ? "legacy" : id;
    if (dataScope !== "legacy") {
      await updateKnowledgeBase(knowledgeBase, "core-ai", dataScope);
      await renameKnowledgeBaseTrack(dataScope, "core-ai", knowledgeBase.careerPath || "Unnamed");
    }

    const account = await createAccount({
      id,
      email: email.trim(),
      fullName: fullName.trim(),
      password,
      legacyOwnerEmail,
    });

    const token = await createSessionToken({
      userId: account.id,
      emailHash: emailHash(account.email),
      dataScope: account.dataScope,
    });
    const response = NextResponse.json(
      { ok: true, fullName: account.fullName, resumeImported },
      { status: 201 }
    );
    response.cookies.set(SESSION_COOKIE_NAME, token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === "production",
      sameSite: "lax",
      maxAge: SESSION_DURATION_MS / 1000,
      path: "/",
    });
    return response;
  } catch (error) {
    if (error instanceof AccountAlreadyExistsError) {
      return NextResponse.json({ error: "An account with this email already exists. Please sign in instead." }, { status: 409 });
    }
    const message = error instanceof Error ? error.message : "Could not create the account.";
    return NextResponse.json({ error: message }, { status: 500 });
  }
}
