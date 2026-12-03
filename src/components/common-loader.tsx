import { cn } from "@/lib/utils";

export function CommonLoader({ className }: { className?: string }) {
  return (
    <div className={cn("common-loader backdrop-blur-sm", className)} role="status" aria-label="Loading">
      <span className="common-loader-spinner" aria-hidden="true" />
    </div>
  );
}
