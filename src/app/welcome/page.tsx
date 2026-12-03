import Link from "next/link";
import { Suspense } from "react";
import { ArrowRight } from "lucide-react";
import { AccountMenu } from "@/components/app/account-menu";

type WelcomePageProps = {
  searchParams: Promise<{ mode?: string | string[] }>;
};

export default function WelcomePage({ searchParams }: WelcomePageProps) {
  return (
    <main className="welcome-tour-page">
      <header className="welcome-tour-header">
        <Link href="/" className="welcome-tour-brand" aria-label="LinkMe home">
          <span>
            <strong>LinkMe</strong>
            <small>your personal resume builder</small>
          </span>
        </Link>
        <AccountMenu compact />
      </header>
      <Suspense
        fallback={
          <section className="welcome-tour-main welcome-tour-loading" role="status">
            <p className="welcome-tour-eyebrow"><span aria-hidden="true" />Preparing your guide</p>
          </section>
        }
      >
        <WelcomePageContent searchParams={searchParams} />
      </Suspense>
    </main>
  );
}

async function WelcomePageContent({ searchParams }: WelcomePageProps) {
  const { mode } = await searchParams;
  const hasImportedResume = mode === "review";

  return (
    <section className="welcome-tour-main welcome-tour-simple" aria-labelledby="welcome-tour-title">
      <div className="welcome-tour-intro">
        <h1 id="welcome-tour-title">
          {hasImportedResume ? "Your resume is in. Let's review it." : "Let's build your Knowledge Base."}
        </h1>
      </div>

      <div className="welcome-tour-actions">
        <Link
          href={hasImportedResume
            ? "/knowledge-base?start=all-content"
            : "/knowledge-base?start=personal-info"}
          className="welcome-tour-primary"
        >
          {hasImportedResume ? "Review my Knowledge Base" : "Start building my Knowledge Base"}
          <ArrowRight aria-hidden="true" />
        </Link>
        <Link href="/" className="welcome-tour-secondary">Skip setup and open Resume Generator</Link>
      </div>
    </section>
  );
}
