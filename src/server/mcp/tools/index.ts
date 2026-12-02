import type { ToolDefinition } from "../types";
import { getCapTable } from "./captable";
import { getCompanySettings } from "./company";
import { getReport, listReports } from "./reports";
import { listSecurities } from "./securities";
import { getStakeholder, listStakeholders } from "./stakeholders";
import { getTransaction, listTransactions } from "./transactions";

/** Every MCP tool, in documentation order. */
export const TOOLS: readonly ToolDefinition[] = [
  getCompanySettings,
  getCapTable,
  listStakeholders,
  getStakeholder,
  listSecurities,
  listTransactions,
  getTransaction,
  listReports,
  getReport,
] as unknown as readonly ToolDefinition[];

export function findTool(name: string): ToolDefinition | undefined {
  return TOOLS.find((t) => t.name === name);
}
