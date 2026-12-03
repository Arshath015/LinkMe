/**
 * Reads an API response and returns the parsed JSON, or throws an Error whose
 * message is the exact failure (server message, or HTTP status + body snippet
 * when the server did not answer with JSON, e.g. a platform timeout).
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readApi<T = Record<string, any>>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    // not JSON
  }
  if (!res.ok || data === null) {
    const serverMsg = (data as { error?: string } | null)?.error;
    const snippet = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    throw new Error(serverMsg ?? `HTTP ${res.status} ${res.statusText}: ${snippet || "empty response"}`);
  }
  return data as T;
}

/** Text for an error toast: always the real message, never a generic one. */
export function errorText(err: unknown, fallback = "Request failed"): string {
  if (err instanceof TypeError) return `Network error: ${err.message} (server unreachable or connection dropped)`;
  return err instanceof Error && err.message ? err.message : fallback;
}
