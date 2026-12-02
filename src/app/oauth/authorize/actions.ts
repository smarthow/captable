"use server";

import { Audit } from "@/server/audit";
import { getServerAuthSession } from "@/server/auth";
import { db } from "@/server/db";
import { getOAuthConfig } from "@/server/oauth";
import {
  approveAuthorization,
  denyAuthorization,
  validateAuthorizationRequest,
} from "@/server/oauth/authorize";
import { OAuthError } from "@/server/oauth/errors";
import { headers } from "next/headers";

export type ConsentResult = { redirectUrl: string } | { error: string };

/**
 * Consent decisions. The original authorization request is re-validated from
 * the raw query string on submit, so nothing the browser sends besides the
 * user's choices (company, scopes) is trusted. Next.js server actions reject
 * cross-origin POSTs, which protects this form against CSRF.
 */
async function revalidate(query: string) {
  const result = await validateAuthorizationRequest(
    db,
    getOAuthConfig(),
    new URLSearchParams(query),
  );
  if (!result.ok) {
    return {
      error: result.redirect ? result.error : result.description,
    } as const;
  }
  return { request: result.request } as const;
}

export async function approveConsent(input: {
  query: string;
  companyId: string;
  scopes: string[];
}): Promise<ConsentResult> {
  const session = await getServerAuthSession();
  if (!session?.user?.id)
    return { error: "Your session expired. Please log in again." };

  const v = await revalidate(input.query);
  if ("error" in v) return { error: v.error ?? "Invalid request" };

  try {
    const { redirectUrl, grantId } = await approveAuthorization(
      db,
      getOAuthConfig(),
      {
        request: v.request,
        userId: session.user.id,
        companyId: input.companyId,
        approvedScopes: input.scopes,
      },
    );

    const h = headers();
    await Audit.create(
      {
        action: "oauthGrant.created",
        companyId: input.companyId,
        actor: { type: "user", id: session.user.id },
        context: {
          requestIp: h.get("x-forwarded-for")?.split(",")[0]?.trim() ?? "",
          userAgent: h.get("user-agent") ?? "",
        },
        target: [{ type: "oauthGrant", id: grantId }],
        summary: `${session.user.name ?? session.user.email} connected ${
          v.request.client.clientName
        } (${input.scopes.join(", ")})`,
      },
      db,
    );

    return { redirectUrl };
  } catch (e) {
    if (e instanceof OAuthError) return { error: e.message };
    throw e;
  }
}

export async function denyConsent(input: {
  query: string;
}): Promise<ConsentResult> {
  const v = await revalidate(input.query);
  if ("error" in v) return { error: v.error ?? "Invalid request" };
  return { redirectUrl: denyAuthorization(getOAuthConfig(), v.request) };
}
