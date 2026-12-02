import type { ToolDefinition } from "../types";
import { getCompanySettings } from "./company";
import { listSecurities } from "./securities";
import { getStakeholder, listStakeholders } from "./stakeholders";

/** Every MCP tool, in documentation order. */
export const TOOLS: readonly ToolDefinition[] = [
  getCompanySettings,
  listStakeholders,
  getStakeholder,
  listSecurities,
] as unknown as readonly ToolDefinition[];

export function findTool(name: string): ToolDefinition | undefined {
  return TOOLS.find((t) => t.name === name);
}
