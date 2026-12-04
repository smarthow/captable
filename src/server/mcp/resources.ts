import type { OAuthScope } from "@/lib/oauth/scopes";
import { getCapTable } from "./tools/captable";
import { getCompanySettings } from "./tools/company";
import { listTransactions } from "./tools/transactions";
import type { ToolDefinition } from "./types";

/**
 * MCP resources: read-only, addressable views of the connected company that
 * a client can attach as context. Each one is backed by a read tool, so it
 * goes through the same scope check, role check (`authorize()`), service and
 * output schema as the tool; a resource never exposes more than its tool.
 *
 * URIs embed the company id so a URI is unambiguous when shared, but only
 * the token's company resolves: any other id is "not found".
 */
export interface ResourceDefinition {
  name: string;
  title: string;
  description: string;
  /** RFC 6570 URI template. */
  uriTemplate: string;
  /** Example URI, also used by resources/list for the token's company. */
  listUri: (companyId: string, today: string) => string;
  scope: OAuthScope;
  /** The read tool that serves the content. */
  tool: ToolDefinition;
  /** Maps URI variables to the tool's arguments (validated by the tool). */
  args: (vars: Record<string, string>) => Record<string, unknown>;
}

export const RESOURCES: readonly ResourceDefinition[] = [
  {
    name: "company-profile",
    title: "Company profile",
    description:
      "The connected company: name, jurisdiction, currency, share classes and equity plans (same content as get_company_settings).",
    uriTemplate: "company://{companyId}/profile",
    listUri: (companyId) => `company://${companyId}/profile`,
    scope: getCompanySettings.scope,
    tool: getCompanySettings as unknown as ToolDefinition,
    args: () => ({}),
  },
  {
    name: "captable-snapshot",
    title: "Cap table snapshot",
    description:
      "Fully diluted cap table as of a date (YYYY-MM-DD), computed by the same engine as the app (same content as get_cap_table).",
    uriTemplate: "captable://{companyId}/snapshot/{date}",
    listUri: (companyId, today) => `captable://${companyId}/snapshot/${today}`,
    scope: getCapTable.scope,
    tool: getCapTable as unknown as ToolDefinition,
    args: (vars) => ({ asOf: vars.date, view: "fully-diluted" }),
  },
  {
    name: "ledger",
    title: "Securities ledger (latest entries)",
    description:
      "The 100 most recent posted entries of the append-only securities ledger, newest first. Use list_transactions to filter or page further.",
    uriTemplate: "ledger://{companyId}",
    listUri: (companyId) => `ledger://${companyId}`,
    scope: listTransactions.scope,
    tool: listTransactions as unknown as ToolDefinition,
    args: () => ({ limit: 100 }),
  },
];
