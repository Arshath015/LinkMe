"use client";

import { useState, Suspense } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import Link from "next/link";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { PasswordInput } from "@/components/ui/password-input";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { CommonLoader } from "@/components/common-loader";
import { AuthShowcase } from "@/components/brand/auth-showcase";
import { readJsonSafely } from "@/lib/clientError";

function LoginForm() {
  const router = useRouter();
  const params = useSearchParams();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function startDemo() {
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/demo-login", { method: "POST" });
      const data = await readJsonSafely<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        setError(data.error || "The demo could not be started.");
        return;
      }
      router.push("/");
      router.refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "The demo could not be started.");
    } finally {
      setLoading(false);
    }
  }

  async function onSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);
    try {
      const res = await fetch("/api/login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ email, password }),
      });
      const data = await readJsonSafely<{ ok?: boolean; error?: string }>(res);
      if (!res.ok || !data.ok) {
        setError(data.error || "Invalid email or password.");
        return;
      }
      const next = params.get("next");
      router.push(next && next.startsWith("/") && !next.startsWith("//") ? next : "/");
      router.refresh();
    } catch (requestError) {
      setError(requestError instanceof Error ? requestError.message : "Could not sign in.");
    } finally {
      setLoading(false);
    }
  }

  return (
    <>
      {loading && <CommonLoader />}
      <Card className="w-full max-w-sm border-border/70 shadow-xl">
        <CardHeader>
          <CardTitle>Sign in to LinkMe</CardTitle>
          <CardDescription>Sign in to continue building your next application.</CardDescription>
        </CardHeader>
        <CardContent>
          <form onSubmit={onSubmit} className="flex flex-col gap-3">
            <Label htmlFor="login-email">Email</Label>
            <Input
              id="login-email"
              type="email"
              autoComplete="email"
              placeholder="you@example.com"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              autoFocus
            />
            <Label htmlFor="login-password">Password</Label>
            <PasswordInput
              id="login-password"
              autoComplete="current-password"
              placeholder="Password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
            {error && <p className="text-sm text-destructive">{error}</p>}
            <Button type="submit" disabled={loading || !email || !password}>
              {loading ? "Signing in..." : "Sign in"}
            </Button>
          </form>
          <Button type="button" variant="outline" className="mt-3 w-full" disabled={loading} onClick={startDemo}>
            Try the demo (no sign-up)
          </Button>
          <p className="mt-2 text-center text-xs text-muted-foreground">
            Opens a private test account with sample data for a fictional candidate.
          </p>
          <p className="mt-4 text-center text-sm text-muted-foreground">
            New here? <Link href="/signup" className="text-primary underline-offset-4 hover:underline">Create an account</Link>
          </p>
        </CardContent>
      </Card>
    </>
  );
}

export default function LoginPage() {
  return (
    <div className="onboarding-page relative grid min-h-dvh flex-1 lg:grid-cols-2">
      <AuthShowcase mode="login" />
      <section className="onboarding-form-side flex items-center justify-center p-6 sm:p-10">
        <Suspense fallback={null}>
          <LoginForm />
        </Suspense>
      </section>
    </div>
  );
}
