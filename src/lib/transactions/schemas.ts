import { z } from "zod";
import { TRANSACTION_TYPES } from "./types";

/** Positive whole number of shares/options, accepted as string or bigint. */
export const QuantitySchema = z
  .union([z.string(), z.bigint(), z.number().int()])
  .transform((value, ctx) => {
    const raw = typeof value === "string" ? value.trim() : value;
    if (typeof raw === "string" && !/^[0-9]+$/.test(raw)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Enter a whole number",
      });
      return z.NEVER;
    }
    const parsed = BigInt(raw);
    if (parsed <= 0n) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "Quantity must be greater than zero",
      });
      return z.NEVER;
    }
    return parsed;
  });

/** Non-negative decimal amount as a string (never a float). */
export const DecimalStringSchema = z
  .string()
  .trim()
  .regex(/^[0-9]+(\.[0-9]{1,10})?$/, "Enter a non-negative decimal amount");

export const CurrencySchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z]{3}$/, "Use an ISO-4217 currency code");

const DateSchema = z.coerce.date();

const CommonFlowFields = {
  effectiveDate: DateSchema,
  approvalDate: DateSchema,
  documentId: z.string().min(1).optional(),
  notes: z.string().trim().max(2000).optional(),
};

export const TransferInputSchema = z.object({
  flow: z.literal("transfer"),
  shareId: z.string().min(1),
  toStakeholderId: z.string().min(1),
  quantity: QuantitySchema,
  pricePerShare: DecimalStringSchema.optional(),
  ...CommonFlowFields,
});

export const CancellationInputSchema = z
  .object({
    flow: z.literal("cancellation"),
    shareId: z.string().min(1).optional(),
    optionId: z.string().min(1).optional(),
    quantity: QuantitySchema,
    ...CommonFlowFields,
  })
  .refine((v) => Boolean(v.shareId) !== Boolean(v.optionId), {
    message: "Select exactly one share certificate or option grant",
    path: ["shareId"],
  });

export const RepurchaseInputSchema = z.object({
  flow: z.literal("repurchase"),
  shareId: z.string().min(1),
  quantity: QuantitySchema,
  pricePerShare: DecimalStringSchema,
  ...CommonFlowFields,
});

export const ExerciseInputSchema = z.object({
  flow: z.literal("exercise"),
  optionId: z.string().min(1),
  /** Share class the exercised shares are issued in. */
  shareClassId: z.string().min(1),
  quantity: QuantitySchema,
  ...CommonFlowFields,
});

export const TransactionFlowInputSchema = z.union([
  TransferInputSchema,
  CancellationInputSchema,
  RepurchaseInputSchema,
  ExerciseInputSchema,
]);

export type TransferInput = z.infer<typeof TransferInputSchema>;
export type CancellationInput = z.infer<typeof CancellationInputSchema>;
export type RepurchaseInput = z.infer<typeof RepurchaseInputSchema>;
export type ExerciseInput = z.infer<typeof ExerciseInputSchema>;
export type TransactionFlowInput = z.infer<typeof TransactionFlowInputSchema>;

export const ReversalInputSchema = z.object({
  transactionId: z.string().min(1),
  effectiveDate: DateSchema,
  approvalDate: DateSchema,
  documentId: z.string().min(1).optional(),
  reason: z.string().trim().min(3).max(2000),
});

export type ReversalInput = z.infer<typeof ReversalInputSchema>;

export const LEDGER_PAGE_SIZE_MAX = 100;

export const LedgerFilterSchema = z
  .object({
    types: z.array(z.enum(TRANSACTION_TYPES)).optional(),
    shareClassId: z.string().min(1).optional(),
    equityPlanId: z.string().min(1).optional(),
    shareId: z.string().min(1).optional(),
    optionId: z.string().min(1).optional(),
    stakeholderId: z.string().min(1).optional(),
    from: DateSchema.optional(),
    to: DateSchema.optional(),
  })
  .refine((v) => !v.from || !v.to || v.from <= v.to, {
    message: "Start date must be before end date",
    path: ["from"],
  });

export type LedgerFilter = z.infer<typeof LedgerFilterSchema>;

export const LedgerListInputSchema = z.object({
  filter: LedgerFilterSchema.optional(),
  cursor: z.string().min(1).nullish(),
  limit: z.number().int().min(1).max(LEDGER_PAGE_SIZE_MAX).default(25),
});

export type LedgerListInput = z.infer<typeof LedgerListInputSchema>;
