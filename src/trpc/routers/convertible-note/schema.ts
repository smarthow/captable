import { CONVERTIBLE_NOTE_STATUSES } from "@/lib/captable/convertible-note";
import { z } from "zod";

/** Non-negative decimal as a string (money, rates). Never a JS float. */
export const ZodDecimalString = z
  .union([z.string(), z.number()])
  .transform((v) => String(v).trim())
  .refine((v) => /^\d+(\.\d+)?$/.test(v), {
    message: "Must be a non-negative decimal number",
  });

const ZodPercentString = ZodDecimalString.refine((v) => Number(v) <= 100, {
  message: "Must be between 0 and 100",
});

const ZodOptionalDecimal = z
  .union([ZodDecimalString, z.literal(""), z.null()])
  .optional()
  .transform((v) => (v === "" || v === undefined ? null : v));

const ZodOptionalPercent = z
  .union([ZodPercentString, z.literal(""), z.null()])
  .optional()
  .transform((v) => (v === "" || v === undefined ? null : v));

const ZodOptionalDate = z
  .union([z.string().date(), z.literal(""), z.null()])
  .optional()
  .transform((v) => (v ? v : null));

export const ZodConvertibleNoteFieldsSchema = z
  .object({
    /** Code of an enabled CompanySettings.instrumentTemplates entry. */
    instrumentTemplateCode: z.string().min(1, "Select an instrument"),
    stakeholderId: z.string().min(1, "Select an investor"),
    capital: ZodDecimalString.refine((v) => Number(v) > 0, {
      message: "Capital must be greater than zero",
    }),
    currency: z
      .string()
      .length(3)
      .transform((v) => v.toUpperCase()),
    conversionCap: ZodOptionalDecimal,
    /** Percentage as typed by the user; stored as a fraction. */
    discountRate: ZodOptionalPercent,
    mfn: z.boolean().default(false),
    additionalTerms: z.string().max(5000).nullish(),
    /** Annual percentage as typed by the user; stored as a fraction. */
    interestRate: ZodOptionalPercent,
    interestMethod: z.enum(["SIMPLE", "COMPOUND"]).nullish(),
    interestAccrual: z
      .enum([
        "DAILY",
        "MONTHLY",
        "SEMI_ANNUALLY",
        "ANNUALLY",
        "YEARLY",
        "CONTINUOUSLY",
      ])
      .nullish(),
    interestPaymentSchedule: z.enum(["DEFERRED", "PAY_AT_MATURITY"]).nullish(),
    issueDate: z.string().date(),
    boardApprovalDate: z.string().date(),
    maturityDate: ZodOptionalDate,
  })
  .superRefine((v, ctx) => {
    if (v.interestRate && !v.interestMethod) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["interestMethod"],
        message: "Select an interest method when an interest rate is set",
      });
    }
    if (v.maturityDate && v.maturityDate <= v.issueDate) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["maturityDate"],
        message: "Maturity date must be after the issue date",
      });
    }
  });

export type TypeZodConvertibleNoteFieldsSchema = z.infer<
  typeof ZodConvertibleNoteFieldsSchema
>;

const ZodDocumentsSchema = z
  .array(z.object({ bucketId: z.string().min(1), name: z.string().min(1) }))
  .default([]);

export const ZodCreateConvertibleNoteSchema = z.object({
  note: ZodConvertibleNoteFieldsSchema,
  documents: ZodDocumentsSchema,
});
export type TypeZodCreateConvertibleNoteSchema = z.infer<
  typeof ZodCreateConvertibleNoteSchema
>;

export const ZodUpdateConvertibleNoteSchema = z.object({
  id: z.string().min(1),
  note: ZodConvertibleNoteFieldsSchema,
  documents: ZodDocumentsSchema,
});
export type TypeZodUpdateConvertibleNoteSchema = z.infer<
  typeof ZodUpdateConvertibleNoteSchema
>;

export const ZodConvertibleNoteIdSchema = z.object({ id: z.string().min(1) });

export const ZodTransitionConvertibleNoteSchema = z.object({
  id: z.string().min(1),
  status: z.enum(CONVERTIBLE_NOTE_STATUSES),
});
export type TypeZodTransitionConvertibleNoteSchema = z.infer<
  typeof ZodTransitionConvertibleNoteSchema
>;

export const ZodConvertConvertibleNoteSchema = z.object({
  id: z.string().min(1),
  shareClassId: z.string().min(1),
  conversionDate: z.string().date(),
  roundPricePerShare: ZodDecimalString.refine((v) => Number(v) > 0, {
    message: "Price per share must be greater than zero",
  }),
  companyCapitalization: z
    .string()
    .regex(/^[1-9]\d*$/, "Must be a positive whole number of shares"),
  documentId: z.string().min(1).nullish(),
});
export type TypeZodConvertConvertibleNoteSchema = z.infer<
  typeof ZodConvertConvertibleNoteSchema
>;
