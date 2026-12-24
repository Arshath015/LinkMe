type ApiHandler<RequestType extends Request> = (request: RequestType) => Promise<Response>;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function isApiErrorCode(value: unknown): value is string {
  return typeof value === "string" && /^[A-Z0-9_]{1,60}$/.test(value);
}

export function withSafeApiErrors<RequestType extends Request>(
  route: string,
  handler: ApiHandler<RequestType>
): ApiHandler<RequestType> {
  return async (request) => {
    let response: Response;
    try {
      response = await handler(request);
    } catch (error) {
      const errorName = error instanceof Error ? error.name : "NonErrorThrow";
      const safeErrorName = errorName.replace(/[^A-Za-z0-9_]/g, "").slice(0, 60) || "UnknownError";
      console.error("[api]", JSON.stringify({
        event: "handler_failed",
        route,
        errorCode: "INTERNAL_API_ERROR",
        errorName: safeErrorName,
      }));
      return Response.json(
        { error: "The request could not be completed.", code: "INTERNAL_API_ERROR" },
        { status: 500, headers: { "Cache-Control": "no-store" } }
      );
    }

    if (response.ok) return response;

    let payload: Record<string, unknown> = {};
    try {
      const body: unknown = await response.clone().json();
      if (isRecord(body)) payload = body;
    } catch {
      payload = {};
    }

    const hasSafeCode = isApiErrorCode(payload.code);
    const errorMessage =
      response.status >= 500 && !hasSafeCode
        ? "The request could not be completed."
        : typeof payload.error === "string"
          ? payload.error
          : "The request could not be completed.";
    const headers = new Headers(response.headers);
    headers.set("Cache-Control", "no-store");
    headers.set("Content-Type", "application/json; charset=utf-8");
    return new Response(JSON.stringify({
      ...payload,
      error: errorMessage,
      code: hasSafeCode ? payload.code : `API_HTTP_${response.status}`,
    }), {
      status: response.status,
      statusText: response.statusText,
      headers,
    });
  };
}
