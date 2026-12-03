import { LinkMeLogo } from "@/components/brand/linkme-logo";

export function AuthShowcase({ mode }: { mode: "login" | "signup" }) {
  const isLogin = mode === "login";

  return (
    <section className="onboarding-showcase hidden flex-col justify-between p-10 lg:flex">
      <div className="flex items-center gap-2">
        <LinkMeLogo aria-hidden="true" label="" className="size-12 shrink-0" />
        <div>
          <p className="text-4xl font-bold leading-none tracking-tight">LinkMe</p>
          <p className="mt-1 text-xs text-white/55">Your Career, Connected.</p>
        </div>
      </div>
      <div className={`max-w-lg ${isLogin ? "relative -top-5" : ""}`}>
        <p className="onboarding-kicker">
          {isLogin ? "Your career story, ready for its next chapter." : "A considered way to build your career story."}
        </p>
        <h1 className="mt-4 text-5xl font-medium leading-[0.98] tracking-[-0.06em]">
          {isLogin ? (
            <>Your next opportunity.<br /><em>Start with clarity.</em></>
          ) : (
            <>Your experience.<br /><em>Clearly presented.</em></>
          )}
        </h1>
        <p className="mt-6 max-w-md text-sm leading-6 text-white/58">
          {isLogin
            ? "Return to your workspace to align your experience with the role, sharpen your resume, and prepare your next application."
            : "LinkMe turns the work you have already done into a focused, evidence-based resume workspace."}
        </p>
        {!isLogin && (
          <div className="onboarding-stats mt-12 flex gap-10">
            <div><strong>01</strong><span>Private workspace</span></div>
            <div><strong>02</strong><span>Evidence first</span></div>
            <div><strong>03</strong><span>ATS ready</span></div>
          </div>
        )}
      </div>
      <p className="text-xs text-primary-foreground/60">
        Private workspace · Evidence-based content · ATS-aware generation
      </p>
    </section>
  );
}
