/**
 * OAuth scopes accepted by the embedded authorization server.
 *
 * This file is the single source of truth for:
 *  - the consent screen (what the user can grant),
 *  - `scopes_supported` in the RFC 8414 / RFC 9728 metadata,
 *  - MCP tool enforcement (each tool declares one required scope),
 *  - the generated reference documentation.
 *
 * Scopes mirror the RBAC subjects. A scope is only an upper bound: the
 * effective permission of a token is always `token scopes ∩ the member's
 * current role in the company`, evaluated on every request.
 *
 * Safe to import from client components (no server-only dependencies).
 */

export const OAUTH_SCOPES = [
  {
    name: "captable:read",
    title: "Read the cap table",
    description:
      "View ownership, share classes and company settings as of any date.",
    access: "read",
  },
  {
    name: "stakeholders:read",
    title: "Read stakeholders",
    description: "View stakeholders and their contact details.",
    access: "read",
  },
  {
    name: "stakeholders:write",
    title: "Manage stakeholders",
    description: "Create and update stakeholders.",
    access: "write",
  },
  {
    name: "securities:read",
    title: "Read securities",
    description: "View shares, options, SAFEs and convertible notes.",
    access: "read",
  },
  {
    name: "securities:write",
    title: "Draft securities",
    description:
      "Create draft share issuances and SAFEs. Drafts never change the cap table until a person issues them in the app.",
    access: "write",
  },
  {
    name: "transactions:read",
    title: "Read the securities ledger",
    description:
      "View ledger transactions (issuances, transfers, cancellations, exercises, conversions).",
    access: "read",
  },
  {
    name: "transactions:write",
    title: "Record transactions",
    description:
      "Record ledger transactions (transfers, cancellations, exercises). Committing requires your explicit confirmation.",
    access: "write",
  },
  {
    name: "fundraise:read",
    title: "Read fundraising",
    description: "View funding rounds, investments and saved scenarios.",
    access: "read",
  },
  {
    name: "fundraise:write",
    title: "Model fundraising",
    description:
      "Save round scenarios and draft convertible notes. Drafts never change the cap table until a person issues them in the app.",
    access: "write",
  },
  {
    name: "reports:read",
    title: "Read reports",
    description: "Generate and download company reports.",
    access: "read",
  },
] as const satisfies readonly {
  name: string;
  title: string;
  description: string;
  access: "read" | "write";
}[];

export type OAuthScope = (typeof OAUTH_SCOPES)[number]["name"];

export const OAUTH_SCOPE_NAMES: readonly OAuthScope[] = OAUTH_SCOPES.map(
  (s) => s.name,
);

const SCOPE_SET = new Set<string>(OAUTH_SCOPE_NAMES);

export function isOAuthScope(value: string): value is OAuthScope {
  return SCOPE_SET.has(value);
}

/** Parses a space-delimited `scope` parameter (RFC 6749 §3.3). */
export function parseScopeParam(value: string | null | undefined): string[] {
  if (!value) return [];
  return Array.from(new Set(value.split(" ").filter(Boolean)));
}

export function formatScopeParam(scopes: readonly string[]): string {
  return scopes.join(" ");
}

/** Keeps only known scopes, in canonical order. */
export function normalizeScopes(scopes: readonly string[]): OAuthScope[] {
  const wanted = new Set(scopes);
  return OAUTH_SCOPE_NAMES.filter((s) => wanted.has(s));
}
