import { z } from "zod";
import { READ_ONLY, ToolError, defineTool } from "../types";
import { RoundModelInput, fundraiseError, toModel } from "./fundraise";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const utcDate = (d: string) => new Date(`${d}T00:00:00.000Z`);

export const simulateConversion = defineTool({
  name: "simulate_conversion",
  title: "Simulate SAFE / note conversion",
  description:
    "Simulate how the connected company's outstanding SAFEs and convertible notes would convert in a priced round, WITHOUT saving anything: per instrument the conversion amount (principal + accrued interest), conversion price, which term won (cap, discount or round price), shares received and post-money ownership. Same engine and inputs as model_round.",
  scope: "fundraise:read",
  permission: { subject: "fundraise", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None (pure simulation).",
  input: RoundModelInput.omit({ convertOutstanding: true }).extend({
    instrumentId: z
      .string()
      .max(64)
      .optional()
      .describe("Only this SAFE / convertible note (id); default all."),
  }),
  output: z.object({
    currency: z.string(),
    roundPricePerShare: z.string(),
    conversions: z.array(
      z.object({
        instrumentId: z.string(),
        holderId: z.string(),
        holderName: z.string(),
        method: z
          .string()
          .describe(
            "POST_MONEY_SAFE, PRE_MONEY_SAFE, MFN_SAFE or CONVERTIBLE_NOTE.",
          ),
        principal: z.string(),
        conversionAmount: z.string().describe("Principal + accrued interest."),
        conversionPrice: z.string(),
        priceBasis: z.enum(["CAP", "DISCOUNT", "ROUND_PRICE"]),
        shares: z.string().describe("Integer string, rounded down."),
        postMoneyOwnership: z
          .string()
          .nullable()
          .describe("Post-money fully-diluted fraction."),
        assumptions: z.array(z.string()),
      }),
    ),
    assumptions: z.array(z.string()),
  }),
  examples: [
    {
      title: "Convert everything in a $10M pre round",
      input: { preMoneyValuation: "10000000", newMoney: "3000000" },
      output: {},
    },
  ],
  async handler(ctx, input) {
    const { instrumentId, ...round } = input;
    const { loadPreRoundCapitalization, loadSettings, engine } = await import(
      "@/server/fundraise/adapter"
    );
    const { toProFormaInput } = await import("@/lib/fundraise/pro-forma");
    try {
      const model = await toModel({ ...round, convertOutstanding: true });
      const settings = await loadSettings(ctx.db, ctx.auth.companyId);
      const cap = await loadPreRoundCapitalization(
        ctx.db,
        ctx.auth.companyId,
        settings,
        model.asOf ?? new Date(),
      );
      const result = engine.modelPricedRound(toProFormaInput(model, cap));
      const byId = new Map(cap.convertibles.map((c) => [c.id, c]));
      const conversions = result.conversions
        .filter((c) => !instrumentId || c.instrumentId === instrumentId)
        .map((c) => ({
          instrumentId: c.instrumentId,
          holderId: c.stakeholderId,
          holderName: cap.stakeholderNames[c.stakeholderId] ?? c.stakeholderId,
          method: byId.get(c.instrumentId)?.method ?? "UNKNOWN",
          principal: byId.get(c.instrumentId)?.principal.toFixed() ?? "0",
          conversionAmount: c.conversionAmount.toFixed(),
          conversionPrice: c.conversionPrice.toFixed(),
          priceBasis: c.priceBasis,
          shares: c.shares.toString(),
          postMoneyOwnership: c.postMoneyOwnership?.toFixed() ?? null,
          assumptions: c.assumptions,
        }));
      if (instrumentId && conversions.length === 0) {
        throw new ToolError(
          "not_found",
          `No outstanding convertible ${instrumentId} in this company`,
        );
      }
      return {
        currency: cap.currency,
        roundPricePerShare: result.pricePerShare.toFixed(),
        conversions,
        assumptions: [...result.assumptions, ...cap.assumptions],
      };
    } catch (e) {
      if (e instanceof ToolError) throw e;
      return fundraiseError(e);
    }
  },
});

export const vestingSchedule = defineTool({
  name: "vesting_schedule",
  title: "Vesting schedule",
  description:
    "Compute a vesting schedule with the cap table engine, WITHOUT saving anything: every vesting event (date, units, cumulative) plus vested/unvested units as of a date. Months-based (e.g. 48 months with a 12-month cliff, monthly thereafter), day-of-month aware.",
  scope: "securities:read",
  permission: { subject: "securities", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None (pure calculation).",
  input: z.object({
    quantity: z
      .string()
      .regex(/^[1-9]\d*$/, "A positive integer string")
      .describe("Units granted (integer string)."),
    startDate: IsoDate.describe("Vesting commencement date."),
    vestingMonths: z
      .number()
      .int()
      .min(0)
      .max(240)
      .describe("Total months; 0 = immediate."),
    cliffMonths: z.number().int().min(0).max(240).default(0),
    frequencyMonths: z
      .number()
      .int()
      .min(1)
      .max(12)
      .default(1)
      .describe("Months between events after the cliff (1 = monthly)."),
    asOf: IsoDate.optional().describe(
      "Report vested/unvested as of this date (default today).",
    ),
  }),
  output: z.object({
    vestedAsOf: z.string(),
    unvestedAsOf: z.string(),
    asOf: z.string(),
    events: z.array(
      z.object({
        date: z.string().describe("YYYY-MM-DD"),
        quantity: z.string(),
        cumulative: z.string(),
      }),
    ),
  }),
  examples: [
    {
      title: "4-year grant with a 1-year cliff",
      input: {
        quantity: "48000",
        startDate: "2026-01-01",
        vestingMonths: 48,
        cliffMonths: 12,
      },
      output: {},
    },
  ],
  async handler(_ctx, input) {
    if (input.cliffMonths > input.vestingMonths) {
      throw new ToolError(
        "invalid_argument",
        "cliffMonths exceeds vestingMonths",
      );
    }
    const { vestingEvents, vestedQuantity, unvestedQuantity } = await import(
      "@/lib/captable"
    );
    const schedule = {
      quantity: BigInt(input.quantity),
      startDate: utcDate(input.startDate),
      vestingMonths: input.vestingMonths,
      cliffMonths: input.cliffMonths,
      frequencyMonths: input.frequencyMonths,
    };
    const asOf = input.asOf ?? new Date().toISOString().slice(0, 10);
    return {
      asOf,
      vestedAsOf: vestedQuantity(schedule, utcDate(asOf)).toString(),
      unvestedAsOf: unvestedQuantity(schedule, utcDate(asOf)).toString(),
      events: vestingEvents(schedule).map((e) => ({
        date: e.date.toISOString().slice(0, 10),
        quantity: e.quantity.toString(),
        cumulative: e.cumulative.toString(),
      })),
    };
  },
});
