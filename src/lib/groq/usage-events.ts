export const GROQ_USAGE_UPDATED_EVENT = "linkme:groq-usage-updated";

export function notifyGroqUsageUpdated(): void {
  if (typeof window !== "undefined") {
    window.dispatchEvent(new Event(GROQ_USAGE_UPDATED_EVENT));
  }
}
