import { CAPTABLE_VIEW_MODES } from "@/lib/captable-view/types";
import type { CapTableViewModel } from "@/lib/captable-view/types";
import { z } from "zod";
import { READ_ONLY, defineTool } from "../types";

const ShareCount = z.string().describe("Integer string (BigInt).");
const DecimalString = z.string().describe("Exact decimal string.");
const Fraction = z
  .string()
  .describe('Fraction of a whole as a decimal string ("0.125" = 12.5 %).');
const Money = z.object({
  amount: DecimalString,
  currency: z.string().describe("ISO 4217 currency code."),
});
const Assumption = z.object({
  key: z.string(),
  label: z.string(),
  type: z.enum(["money", "percent", "shares", "date", "text"]),
  value: z
    .union([Money, z.string()])
    .describe(
      "Money for type=money; otherwise a string (fraction, share count, ISO date or text).",
    ),
});

/** Mirrors `CapTableViewModel` (src/lib/captable-view/types.ts) exactly. */
export const CapTableOutput = z.object({
  companyId: z.string(),
  asOf: z.string().describe("ISO date (YYYY-MM-DD) of the positions."),
  mode: z.enum(CAPTABLE_VIEW_MODES),
  currency: z.string().describe("Company functional currency (ISO 4217)."),
  locale: z.string(),
  shareClasses: z.array(
    z.object({
      id: z.string(),
      name: z.string(),
      classType: z.string(),
      authorized: ShareCount,
      issued: ShareCount,
      reserved: ShareCount,
      available: ShareCount,
      usage: z.enum(["ok", "near-limit", "over-limit"]),
    }),
  ),
  rows: z.array(
    z.object({
      stakeholderId: z.string(),
      name: z.string(),
      relationship: z.string(),
      sharesByClass: z.record(ShareCount),
      options: ShareCount,
      warrants: ShareCount,
      convertibles: ShareCount,
      total: ShareCount,
      ownership: Fraction,
      invested: Money.nullable(),
    }),
  ),
  pool: z.object({ available: ShareCount, ownership: Fraction }).nullable(),
  totals: z.object({
    sharesByClass: z.record(ShareCount),
    options: ShareCount,
    warrants: ShareCount,
    convertibles: ShareCount,
    total: ShareCount,
    ownership: Fraction,
    invested: Money.nullable(),
  }),
  convertibles: z.object({
    rows: z.array(
      z.object({
        id: z.string(),
        publicId: z.string(),
        instrument: z.string(),
        instrumentLabel: z.string(),
        holderName: z.string(),
        principal: Money,
        accruedInterest: Money.nullable(),
        conversionAmount: Money,
        conversionPrice: Money.nullable(),
        conversionMethod: z.string(),
        targetShareClassName: z.string().nullable(),
        asConvertedShares: ShareCount.nullable(),
        ownership: Fraction.nullable(),
        assumptions: z.array(Assumption),
      }),
    ),
    assumptions: z.array(Assumption),
    includedInFullyDiluted: z.boolean(),
    totals: z.object({ principal: Money, asConvertedShares: ShareCount }),
  }),
  warnings: z.array(
    z.object({
      code: z.string(),
      severity: z.enum(["info", "warning", "error"]),
      message: z.string(),
      shareClassId: z.string().optional(),
    }),
  ),
  isEmpty: z.boolean(),
});

const todayUtc = () => new Date().toISOString().slice(0, 10);

export const getCapTable = defineTool({
  name: "get_cap_table",
  title: "Get cap table",
  description:
    "Get the connected company's cap table as of a date: holders × share classes, options, warrants, convertibles as-converted (pro forma, with their assumptions), ownership fractions, authorized/issued/reserved/available per class and jurisdiction warnings. Computed by the same engine and view model as the app's Cap table page. Use view=outstanding for issued shares only or fully-diluted (default) to include options, the unallocated pool and convertibles.",
  scope: "captable:read",
  permission: { subject: "captable", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None.",
  input: z.object({
    asOf: z
      .string()
      .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
      .optional()
      .describe("ISO date (YYYY-MM-DD). Defaults to today (UTC)."),
    view: z
      .enum(CAPTABLE_VIEW_MODES)
      .default("fully-diluted")
      .describe("outstanding or fully-diluted."),
  }),
  output: CapTableOutput,
  examples: [
    { title: "Fully diluted, today", input: {}, output: {} },
    {
      title: "Outstanding shares at year end",
      input: { asOf: "2026-12-31", view: "outstanding" },
      output: {},
    },
  ],
  async handler(ctx, input) {
    // Services are imported lazily so tool definitions stay loadable without
    // the server runtime (docs generator, registry tests).
    const { buildCapTableViewModel } = await import(
      "@/server/captable/build-view-model"
    );
    const { loadCapTableInputs } = await import(
      "@/server/captable/load-inputs"
    );
    return toOutput(
      buildCapTableViewModel(
        await loadCapTableInputs({
          db: ctx.db,
          companyId: ctx.auth.companyId,
          asOf: input.asOf ?? todayUtc(),
          mode: input.view,
        }),
      ),
    );
  },
});

/**
 * Compile-time contract with the shared view model: if `CapTableViewModel`
 * drops a field or changes a field's type, this stops type-checking (and the
 * docs/outputSchema must be updated with it).
 */
const toOutput = (view: CapTableViewModel): z.infer<typeof CapTableOutput> =>
  view;
