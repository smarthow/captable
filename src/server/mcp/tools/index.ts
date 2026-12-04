import type { ToolDefinition } from "../types";
import { getCapTable } from "./captable";
import { getCompanySettings } from "./company";
import { draftConvertibleNote, draftSafe } from "./convertibles-write";
import { listRounds, modelRound } from "./fundraise";
import { deleteRoundScenario, saveRoundScenario } from "./fundraise-write";
import { getReport, listReports } from "./reports";
import { listSecurities } from "./securities";
import { draftIssuance } from "./securities-write";
import { simulateConversion, vestingSchedule } from "./simulation";
import { getStakeholder, listStakeholders } from "./stakeholders";
import { createStakeholder } from "./stakeholders-write";
import { getTransaction, listTransactions } from "./transactions";
import { recordTransaction } from "./transactions-write";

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
  listRounds,
  modelRound,
  simulateConversion,
  vestingSchedule,
  saveRoundScenario,
  deleteRoundScenario,
  createStakeholder,
  draftIssuance,
  draftSafe,
  draftConvertibleNote,
  recordTransaction,
] as unknown as readonly ToolDefinition[];

export function findTool(name: string): ToolDefinition | undefined {
  return TOOLS.find((t) => t.name === name);
}
