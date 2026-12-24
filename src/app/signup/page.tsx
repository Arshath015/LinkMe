"use client";

import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { FileText, Upload, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { AuthShowcase } from "@/components/brand/auth-showcase";
import { MAX_PASSWORD_LENGTH, MIN_PASSWORD_LENGTH } from "@/lib/password-policy";
import { CommonLoader } from "@/components/common-loader";
import { readJsonSafely } from "@/lib/clientError";

export default function SignupPage() {
  const router = useRouter();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [resume, setResume] = useState<File | null>(null);
  const [resumeDragging, setResumeDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [step, setStep] = useState(1);

  function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError(null);
    if (step < 4) {
      nextStep();
      return;
    }
    setError("Use the button below to import your resume or skip the import step.");
  }

  async function createWorkspace() {
    setError(null);
    if (password !== confirmPassword) {
      setError("Passwords do not match.");
      return;
    }

    setLoading(true);
    try {
      const form = new FormData();
      form.set("fullName", fullName.trim());
      form.set("email", email.trim());
      form.set("password", password);
      form.set("confirmPassword", confirmPassword);
      if (resume) form.set("resume", resume);

      const response = await fetch("/api/signup", { method: "POST", body: form });
      const data = await readJsonSafely<{
        ok?: boolean;
        error?: string;
        resumeImported?: boolean;
      }>(response);
      if (!response.ok || !data.ok) {
        setError(data.error || "Could not create your account.");
        return;
      }
      router.replace(data.resumeImported ? "/welcome?mode=review" : "/welcome?mode=build");
      router.refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not create your account.");
    } finally {
      setLoading(false);
    }
  }

  function chooseResume(file: File | undefined) {
    if (!file) return;
    const acceptedTypes = [
      "application/pdf",
      "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
      "text/plain",
    ];
    const acceptedExtension = /\.(pdf|docx|txt)$/i.test(file.name);
    if (!acceptedTypes.includes(file.type) && !acceptedExtension) {
      setError("Choose a PDF, DOCX, or TXT resume.");
      return;
    }
    if (file.size > 4 * 1024 * 1024) {
      setError("Resume files must be 4 MB or smaller.");
      return;
    }
    setError(null);
    setResume(file);
  }

  function nextStep() {
    setError(null);
    if (step === 1 && !fullName.trim()) {
      setError("Tell us your name so we can personalize your workspace.");
      return;
    }
    if (step === 2 && !email.trim()) {
      setError("Add an email address so you can securely sign in.");
      return;
    }
    if (step === 3) {
      if (password.length < MIN_PASSWORD_LENGTH) {
        setError(`Use at least ${MIN_PASSWORD_LENGTH} characters for your password.`);
        return;
      }
      if (password !== confirmPassword) {
        setError("Passwords do not match.");
        return;
      }
    }
    setStep((current) => Math.min(current + 1, 4));
  }

  return (
    <div className="onboarding-page relative grid min-h-dvh flex-1 lg:grid-cols-2">
      {loading && <CommonLoader />}
      <AuthShowcase mode="signup" />
      <section className="onboarding-form-side flex items-center justify-center p-6 sm:p-10">
      <Card className="onboarding-card w-full max-w-md border-0 bg-transparent shadow-none">
        <CardHeader>
          <CardTitle>Create your LinkMe account</CardTitle>
          <CardDescription>A few quick questions, then your private workspace is ready.</CardDescription>
          <div className="mt-4">
            <div className="flex items-center justify-between text-xs text-muted-foreground">
              <span>Step {step} of 4</span>
              <span>{step === 4 ? "Optional import" : "Account setup"}</span>
            </div>
            <div className="mt-2 flex gap-1">
              {[1, 2, 3, 4].map((item) => (
                <span key={item} className={`h-1 flex-1 rounded-full ${item <= step ? "bg-primary" : "bg-muted"}`} />
              ))}
            </div>
          </div>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="flex flex-col gap-3">
            {step === 1 && (
              <>
                <p className="text-lg font-medium tracking-tight">What should we call you?</p>
                <Label htmlFor="signup-name">Full name</Label>
                <Input id="signup-name" autoComplete="name" value={fullName} onChange={(event) => setFullName(event.target.value)} maxLength={120} autoFocus />
              </>
            )}
            {step === 2 && (
              <>
                <p className="text-lg font-medium tracking-tight">Where can we reach you?</p>
                <Label htmlFor="signup-email">Email address</Label>
                <Input id="signup-email" type="email" autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} maxLength={254} autoFocus />
              </>
            )}
            {step === 3 && (
              <>
                <p className="text-lg font-medium tracking-tight">Create a secure password</p>
                <Label htmlFor="signup-password">Password</Label>
                <PasswordInput id="signup-password" autoComplete="new-password" value={password} onChange={(event) => setPassword(event.target.value)} minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} autoFocus />
                <Label htmlFor="signup-confirm-password">Confirm password</Label>
                <PasswordInput id="signup-confirm-password" autoComplete="new-password" value={confirmPassword} onChange={(event) => setConfirmPassword(event.target.value)} minLength={MIN_PASSWORD_LENGTH} maxLength={MAX_PASSWORD_LENGTH} />
              </>
            )}
            {step === 4 && (
              <>
                <p className="text-lg font-medium tracking-tight">Do you already have a resume?</p>
                <Label htmlFor="signup-resume">Upload existing resume</Label>
                <div
                  className={`rounded-xl border border-dashed p-4 transition-colors ${resumeDragging ? "border-primary bg-primary/10" : "border-border/80 bg-muted/20"}`}
                  onDragOver={(event) => { event.preventDefault(); setResumeDragging(true); }}
                  onDragLeave={() => setResumeDragging(false)}
                  onDrop={(event) => { event.preventDefault(); setResumeDragging(false); chooseResume(event.dataTransfer.files?.[0]); }}
                >
                  <Input id="signup-resume" className="sr-only" type="file" accept=".pdf,.docx,.txt,application/pdf,application/vnd.openxmlformats-officedocument.wordprocessingml.document,text/plain" onChange={(event) => chooseResume(event.target.files?.[0])} />
                  {!resume ? (
                    <label htmlFor="signup-resume" className="flex cursor-pointer flex-col items-center gap-2 text-center">
                      <span className="rounded-full bg-primary/10 p-2 text-primary"><Upload className="size-5" /></span>
                      <span className="text-sm font-medium">Drop your resume here</span>
                      <span className="text-xs text-muted-foreground">or click to browse · PDF, DOCX, or TXT up to 4 MB</span>
                    </label>
                  ) : (
                    <div className="flex items-center gap-3">
                      <span className="rounded-lg bg-primary/10 p-2 text-primary"><FileText className="size-5" /></span>
                      <div className="min-w-0 flex-1"><p className="truncate text-sm font-medium">{resume.name}</p><p className="text-xs text-muted-foreground">{(resume.size / 1024 / 1024).toFixed(2)} MB · Ready to import</p></div>
                      <Button type="button" variant="ghost" size="icon-sm" aria-label="Remove uploaded resume" onClick={() => setResume(null)}><X /></Button>
                    </div>
                  )}
                </div>
                <p className="text-xs text-muted-foreground">You can skip this and build your Knowledge Base manually.</p>
              </>
            )}
            {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
            <div className="mt-2 flex gap-2">
              {step > 1 && <Button type="button" variant="outline" className="onboarding-back-button" onClick={() => { setError(null); setStep((current) => current - 1); }}>Back</Button>}
              {step < 4 ? (
                <Button type="button" className="flex-1" onClick={nextStep}>Continue</Button>
              ) : (
                <Button type="button" className="flex-1" onClick={() => void createWorkspace()} disabled={loading || !fullName.trim() || !email || !password || !confirmPassword}>
                  {loading
                    ? (resume ? "Importing resume..." : "Creating account...")
                    : resume
                      ? "Import resume & create workspace"
                      : "Skip resume import & create workspace"}
                </Button>
              )}
            </div>
          </form>
          <p className="mt-4 text-center text-sm text-muted-foreground">
            Already have an account? <Link href="/login" className="text-primary underline-offset-4 hover:underline">Sign in</Link>
          </p>
        </CardContent>
      </Card>
      </section>
    </div>
  );
}
