import type { OAuthScope } from "@/lib/oauth/scopes";
import { z } from "zod";

/**
 * MCP prompts: reusable, user-invoked workflows. A prompt only returns
 * instructions that name the exact tools and resources to use; it never
 * reads data itself, so prompts/get is cheap and can't leak anything the
 * token's scopes don't already allow. Arguments are strings (MCP prompts).
 */
export interface PromptDefinition<Args extends z.ZodRawShape = z.ZodRawShape> {
  name: string;
  title: string;
  description: string;
  /** Registered only when the token has this scope. */
  scope: OAuthScope;
  args: Args;
  render: (
    args: z.infer<z.ZodObject<Args>>,
    ctx: { companyId: string; today: string },
  ) => string;
}

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const Decimal = z
  .string()
  .regex(/^\d+(\.\d+)?$/, "A decimal number, e.g. 8000000");

function definePrompt<Args extends z.ZodRawShape>(
  p: PromptDefinition<Args>,
): PromptDefinition<Args> {
  return p;
}

/** Quarter "2026-Q4" → first and last day. */
export function quarterRange(quarter: string): { from: string; to: string } {
  const [year, q] = quarter.split("-Q").map(Number) as [number, number];
  const startMonth = (q - 1) * 3;
  const from = new Date(Date.UTC(year, startMonth, 1));
  const to = new Date(Date.UTC(year, startMonth + 3, 0));
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(from), to: iso(to) };
}

export const boardSummary = definePrompt({
  name: "board_summary",
  title: "Board summary of the cap table",
  description:
    "Prepare a board-ready summary of ownership as of a date: fully diluted holders, share classes, option pool usage, outstanding convertibles and recent ledger activity.",
  scope: "captable:read",
  args: {
    asOf: IsoDate.optional().describe("YYYY-MM-DD; defaults to today."),
  },
  render: ({ asOf }, { companyId, today }) => {
    const date = asOf ?? today;
    return [
      `Prepare a concise board summary of our cap table as of ${date}.`,
      "",
      "Steps:",
      `1. Read the company profile (resource company://${companyId}/profile, or get_company_settings) for the name, currency, share classes and equity plans.`,
      `2. Call get_cap_table with asOf "${date}" twice: view "fully-diluted" and view "outstanding".`,
      "3. If you have transactions:read, call list_transactions for the 90 days up to that date to list notable activity (issuances, transfers, cancellations, exercises).",
      "",
      "Write:",
      "- A headline table: top holders by fully diluted ownership (name, shares, %), then all others grouped.",
      "- Share classes and authorized vs issued; option pool granted / available.",
      "- Outstanding SAFEs and notes with their pro forma effect, if any.",
      "- Changes in the period, one line each.",
      "",
      "Rules: copy share counts and amounts exactly as returned (decimal strings, never rounded except in % columns, to 2 decimals). Do not create or change anything.",
    ].join("\n");
  },
});

export const modelNextRound = definePrompt({
  name: "model_next_round",
  title: "Model the next priced round",
  description:
    "Model a priced round from a pre-money valuation and new money: dilution per holder, option pool top-up, and how outstanding SAFEs and notes convert. Nothing is saved unless you ask.",
  scope: "fundraise:read",
  args: {
    preMoneyValuation: Decimal.describe("Pre-money valuation, e.g. 8000000."),
    newMoney: Decimal.describe("New money raised, e.g. 2000000."),
    targetPostPoolPct: z
      .string()
      .regex(/^0?\.\d+$/, "A fraction, e.g. 0.1 for 10%")
      .optional()
      .describe("Option pool after the round, as a fraction (0.1 = 10%)."),
  },
  render: ({ preMoneyValuation, newMoney, targetPostPoolPct }) => {
    const model = {
      preMoneyValuation,
      newMoney,
      ...(targetPostPoolPct ? { targetPostPoolPct } : {}),
    };
    return [
      `Model our next priced round: ${JSON.stringify(model)}.`,
      "",
      "Steps:",
      `1. Call model_round with ${JSON.stringify(model)}.`,
      "2. Call simulate_conversion with the same inputs to show, per SAFE and note, the conversion price, which term won (cap, discount or round price) and the shares received.",
      "3. Call list_rounds to place this round after the previous ones.",
      "",
      "Write: price per share; a before/after ownership table (pre-round %, post-round %, change in points) for every holder group; the pool top-up and who bears it; conversions; the post-money valuation.",
      "",
      "Rules: this is a simulation. Do not save anything. If the user then asks to keep it and you have fundraise:write, call save_round_scenario with the same model (a SCENARIO only, nothing issued) and give them its name.",
    ].join("\n");
  },
});

export const quarterlyLedgerReview = definePrompt({
  name: "quarterly_ledger_review",
  title: "Quarterly ledger review",
  description:
    "Review one quarter of the securities ledger: every entry, reversals, missing documents or approvals, and the ownership change from the start to the end of the quarter.",
  scope: "transactions:read",
  args: {
    quarter: z
      .string()
      .regex(/^\d{4}-Q[1-4]$/, "Use YYYY-Qn, e.g. 2026-Q4")
      .describe("Quarter to review, e.g. 2026-Q4."),
  },
  render: ({ quarter }, { companyId }) => {
    const { from, to } = quarterRange(quarter);
    return [
      `Review the securities ledger for ${quarter} (${from} to ${to}).`,
      "",
      "Steps:",
      `1. Call list_transactions with from "${from}" and to "${to}", following nextCursor until it is null.`,
      "2. For entries that need detail, call get_transaction.",
      `3. If you have captable:read, compare get_cap_table (view "outstanding") as of the day before ${from} and as of ${to} (or read captable://${companyId}/snapshot/${to}).`,
      "",
      "Write:",
      "- A table of the quarter's entries by type with totals (quantities and amounts, exact).",
      "- Flags: reversals and what they corrected; entries without a document or approval date; transfers at an unusual price; cancelled certificates.",
      "- The net change in outstanding shares and the holders whose ownership changed most.",
      "",
      "Rules: the ledger is append-only and read-only here. Point out issues and suggest what a person should record in the app (Securities › Transactions); do not try to change anything.",
    ].join("\n");
  },
});

export const PROMPTS: readonly PromptDefinition[] = [
  boardSummary,
  modelNextRound,
  quarterlyLedgerReview,
] as unknown as readonly PromptDefinition[];
