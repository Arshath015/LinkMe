const RETRY_DELAYS_MS = [300, 600] as const;
const TRANSIENT_CODES = new Set([
  "ECONNRESET",
  "ETIMEDOUT",
  "ECONNREFUSED",
  "EPIPE",
  "EAI_AGAIN",
  "ENETUNREACH",
  "EHOSTUNREACH",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_HEADERS_TIMEOUT",
  "UND_ERR_SOCKET",
  "08000",
  "08003",
  "08006",
  "08001",
  "57P01",
  "57P02",
  "57P03",
]);
const TRANSIENT_BLOB_ERRORS = new Set(["BlobServiceNotAvailable", "BlobUnknownError"]);

function isTransientStoreError(error: unknown): boolean {
  let current = error;
  for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth++) {
    const value = current as Record<string, unknown>;
    if (
      (typeof value.code === "string" && TRANSIENT_CODES.has(value.code)) ||
      (typeof value.name === "string" && TRANSIENT_BLOB_ERRORS.has(value.name)) ||
      [500, 502, 503, 504].includes(
        typeof value.statusCode === "number" ? value.statusCode : Number(value.status)
      )
    ) {
      return true;
    }
    current = value.cause;
  }
  return false;
}

function pause(milliseconds: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, milliseconds));
}

export async function retryTransientStoreOperation<T>(
  operation: () => Promise<T>,
  wait: (milliseconds: number) => Promise<void> = pause
): Promise<T> {
  for (let attempt = 0; ; attempt++) {
    try {
      return await operation();
    } catch (error) {
      if (isBlobQuotaError(error)) {
        throw new Error(
          "Vercel Blob monthly operation quota reached. Configure DATABASE_URL to use Postgres storage."
        );
      }
      const delay = RETRY_DELAYS_MS[attempt];
      if (delay === undefined || !isTransientStoreError(error)) throw error;
      await wait(delay);
    }
  }

  function isBlobQuotaError(error: unknown): boolean {
    let current = error;
    for (let depth = 0; depth < 4 && typeof current === "object" && current !== null; depth++) {
      const value = current as Record<string, unknown>;
      const name = typeof value.name === "string" ? value.name.toLowerCase() : "";
      const message = typeof value.message === "string" ? value.message.toLowerCase() : "";
      if (name.includes("quota") || message.includes("quota exceeded") || message.includes("monthly limit")) {
        return true;
      }
      current = value.cause;
    }
    return false;
  }
}
