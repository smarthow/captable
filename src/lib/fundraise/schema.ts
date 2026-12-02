import { z } from "zod";
import { CURRENCY_REGEX, DECIMAL_STRING_REGEX } from "./money";

/**
 * Money and ratios travel as decimal strings end-to-end (never JS floats) and
 * are parsed into Decimal on the server. Share counts travel as integer
 * strings and are parsed into BigInt.
 */
const decimalString = z
  .string()
  .trim()
  .regex(DECIMAL_STRING_REGEX, "Must be a decimal number");

const positiveDecimal = decimalString.refine(
  (v) => !/^-/.test(v) && /[1-9]/.test(v),
  "Must be greater than 0",
);

const nonNegativeDecimal = decimalString.refine(
  (v) => !/^-/.test(v),
  "Must not be negative",
);

/** Percentage expressed as a decimal fraction in [0, 1), e.g. "0.10" = 10%. */
const fraction = nonNegativeDecimal.refine((v) => Number(v) < 1, {
  message: "Must be lower than 100%",
});

const positiveIntegerString = z
  .string()
  .trim()
  .regex(/^\d+$/, "Must be a whole number")
  .refine((v) => BigInt(v) > 0n, "Must be greater than 0");

const currency = z
  .string()
  .trim()
  .toUpperCase()
  .regex(CURRENCY_REGEX, "ISO-4217 currency code, e.g. USD");

export const ROUND_TYPES = [
  "PRE_SEED",
  "SEED",
  "SERIES_A",
  "SERIES_B",
  "SERIES_C",
  "BRIDGE",
  "OTHER",
] as const;

export const ZodRoundInvestorSchema = z
  .object({
    stakeholderId: z.string().min(1),
    /** Amount actually wired, in `originalCurrency`. */
    originalAmount: positiveDecimal,
    originalCurrency: currency,
    /** Functional-currency units per 1 unit of original currency. */
    fxRate: positiveDecimal.optional(),
    fxDate: z.coerce.date().optional(),
    /** Optional override; defaults to floor(amount / pricePerShare). */
    shares: positiveIntegerString.optional(),
    comments: z.string().max(1000).optional(),
  })
  .superRefine((inv, ctx) => {
    // Cross-field check runs again on the server against the company's
    // functional currency; here we only require fxRate+fxDate together.
    if ((inv.fxRate === undefined) !== (inv.fxDate === undefined)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: inv.fxRate === undefined ? ["fxRate"] : ["fxDate"],
        message: "FX rate and FX date must be provided together",
      });
    }
  });

export type TRoundInvestor = z.infer<typeof ZodRoundInvestorSchema>;

export const ZodRoundDetailsSchema = z.object({
  name: z.string().trim().min(1).max(120),
  roundType: z.enum(ROUND_TYPES),
  shareClassId: z.string().min(1),
  closingDate: z.coerce.date(),
  boardApprovalDate: z.coerce.date().optional(),
  /** In company functional currency. */
  pricePerShare: positiveDecimal,
  preMoneyValuation: positiveDecimal.optional(),
});

export type TRoundDetails = z.infer<typeof ZodRoundDetailsSchema>;

export const ZodRoundDocumentSchema = z.object({
  name: z.string().min(1),
  bucketId: z.string().min(1),
});

export const ZodRecordRoundSchema = ZodRoundDetailsSchema.extend({
  investors: z
    .array(ZodRoundInvestorSchema)
    .min(1, "Add at least one investor")
    .superRefine((investors, ctx) => {
      const seen = new Set<string>();
      investors.forEach((inv, i) => {
        if (seen.has(inv.stakeholderId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [i, "stakeholderId"],
            message: "Investor listed twice; combine the amounts instead",
          });
        }
        seen.add(inv.stakeholderId);
      });
    }),
  documents: z.array(ZodRoundDocumentSchema).default([]),
  /** Optional: a saved scenario this round was recorded from. */
  fromScenarioId: z.string().optional(),
});

export type TRecordRound = z.infer<typeof ZodRecordRoundSchema>;

/** Pro-forma modeler input (nothing is issued). */
export const ZodModelRoundSchema = z.object({
  preMoneyValuation: positiveDecimal,
  newMoney: positiveDecimal,
  /** Target unallocated pool as a fraction of post-round fully diluted. */
  targetPostPoolPct: fraction.default("0"),
  /** As-of date for positions and convertible interest. Defaults to today. */
  asOf: z.coerce.date().optional(),
  /** Include outstanding SAFEs / convertible notes in the conversion. */
  convertOutstanding: z.boolean().default(true),
  /** Optional allocation of new money; remainder is shown as "unallocated". */
  investors: z
    .array(
      z.object({
        stakeholderId: z.string().min(1).optional(),
        label: z.string().min(1).max(120),
        amount: positiveDecimal,
      }),
    )
    .superRefine((investors, ctx) => {
      // The engine returns one share line per investment; a holder listed
      // twice would collide in the pro-forma table.
      const seen = new Set<string>();
      investors.forEach((inv, i) => {
        if (!inv.stakeholderId) return;
        if (seen.has(inv.stakeholderId)) {
          ctx.addIssue({
            code: z.ZodIssueCode.custom,
            path: [i, "stakeholderId"],
            message: "Investor listed twice; combine the amounts instead",
          });
        }
        seen.add(inv.stakeholderId);
      });
    })
    .default([]),
});

export type TModelRound = z.infer<typeof ZodModelRoundSchema>;

export const ZodSaveScenarioSchema = z.object({
  name: z.string().trim().min(1).max(120),
  roundType: z.enum(ROUND_TYPES).default("OTHER"),
  model: ZodModelRoundSchema,
});

export type TSaveScenario = z.infer<typeof ZodSaveScenarioSchema>;
