/**
 * Reads an API response as text first, returning JSON or a useful error when
 * a gateway/server failure has an empty or non-JSON response body.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export async function readJsonSafely<T = Record<string, any>>(res: Response): Promise<T> {
  const text = await res.text();
  let data: unknown = null;
  try {
    data = JSON.parse(text);
  } catch {
    data = null;
  }
  if (!res.ok || data === null) {
    const serverMsg = (data as { error?: string } | null)?.error;
    const snippet = text.replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);
    if (serverMsg) throw new Error(serverMsg);
    if (res.status >= 500) {
      throw new Error(
        `Server is waking up or temporarily unavailable (HTTP ${res.status}). Please retry in a few seconds.`
      );
    }
    if (data === null && res.ok) {
      throw new Error("The server returned an invalid response. Please retry in a few seconds.");
    }
    throw new Error(`HTTP ${res.status} ${res.statusText}: ${snippet || "empty response"}`);
  }
  return data as T;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export function readApi<T = Record<string, any>>(res: Response): Promise<T> {
  return readJsonSafely<T>(res);
}

/** Text for an error toast: always the real message, never a generic one. */
export function errorText(err: unknown, fallback = "Request failed"): string {
  if (err instanceof TypeError) return `Network error: ${err.message} (server unreachable or connection dropped)`;
  return err instanceof Error && err.message ? err.message : fallback;
}
