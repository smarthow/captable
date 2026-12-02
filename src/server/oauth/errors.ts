/**
 * OAuth 2.1 error responses (RFC 6749 §5.2, RFC 7591 §3.2.2, RFC 8707 §2).
 */
export type OAuthErrorCode =
  | "invalid_request"
  | "invalid_client"
  | "invalid_grant"
  | "unauthorized_client"
  | "unsupported_grant_type"
  | "unsupported_response_type"
  | "invalid_scope"
  | "invalid_target"
  | "access_denied"
  | "server_error"
  | "temporarily_unavailable"
  | "invalid_redirect_uri"
  | "invalid_client_metadata"
  | "unsupported_token_type";

const DEFAULT_STATUS: Partial<Record<OAuthErrorCode, number>> = {
  invalid_client: 401,
  server_error: 500,
  temporarily_unavailable: 503,
};

export class OAuthError extends Error {
  readonly code: OAuthErrorCode;
  readonly status: number;
  readonly headers: Record<string, string>;

  constructor(
    code: OAuthErrorCode,
    description: string,
    options?: { status?: number; headers?: Record<string, string> },
  ) {
    super(description);
    this.name = "OAuthError";
    this.code = code;
    this.status = options?.status ?? DEFAULT_STATUS[code] ?? 400;
    this.headers = options?.headers ?? {};
  }

  toJSON() {
    return { error: this.code, error_description: this.message };
  }
}

export const NO_STORE_HEADERS = {
  "Cache-Control": "no-store",
  Pragma: "no-cache",
} as const;

export function oauthJson(
  body: unknown,
  init?: { status?: number; headers?: Record<string, string> },
): Response {
  return new Response(JSON.stringify(body), {
    status: init?.status ?? 200,
    headers: {
      "Content-Type": "application/json",
      ...NO_STORE_HEADERS,
      ...init?.headers,
    },
  });
}

export function oauthErrorResponse(error: unknown): Response {
  if (error instanceof OAuthError) {
    return oauthJson(error.toJSON(), {
      status: error.status,
      headers: error.headers,
    });
  }
  console.error("[oauth] unexpected error", error);
  return oauthJson(
    { error: "server_error", error_description: "Unexpected error" },
    { status: 500 },
  );
}
