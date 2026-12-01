import { z } from "zod";
import {
  INSTRUMENT_KINDS,
  type InstrumentTemplate,
  type VestingTemplate,
} from "../captable/types";

/** Product modules a company can enable/disable (CompanySettings.enabledModules). */
export const MODULES = [
  "captable",
  "securities",
  "fundraise",
  "transactions",
  "reports",
] as const;
export type TModule = (typeof MODULES)[number];

export const isModuleEnabled = (
  enabledModules: readonly string[],
  module: TModule,
): boolean => enabledModules.includes(module);

const decimalString = z
  .string()
  .regex(/^-?\d+(\.\d+)?$/, "Must be a decimal number");

export const vestingTemplateSchema = z.object({
  key: z.string().min(1),
  label: z.string().min(1),
  vestingMonths: z.number().int().min(0),
  cliffMonths: z.number().int().min(0),
  frequencyMonths: z.number().int().min(1),
  acceleration: z
    .enum(["NONE", "SINGLE_TRIGGER", "DOUBLE_TRIGGER"])
    .optional(),
}) satisfies z.ZodType<VestingTemplate>;

export const instrumentTemplateSchema = z.object({
  key: z.string().min(1),
  kind: z.enum(INSTRUMENT_KINDS),
  label: z.string().min(1),
  enabled: z.boolean(),
  defaults: z
    .object({
      valuationCap: decimalString.optional(),
      discountRate: decimalString.optional(),
      interestRate: decimalString.optional(),
      interestMethod: z.enum(["SIMPLE", "COMPOUND"]).optional(),
      termMonths: z.number().int().min(1).optional(),
      proRata: z.boolean().optional(),
    })
    .optional(),
}) satisfies z.ZodType<InstrumentTemplate>;

/** CompanySettings.instrumentTemplates JSON (keys must be unique). */
export const instrumentTemplatesSchema = z
  .array(instrumentTemplateSchema)
  .refine((ts) => new Set(ts.map((t) => t.key)).size === ts.length, {
    message: "Instrument template keys must be unique",
  });

/** CompanySettings.vestingTemplates JSON (keys must be unique). */
export const vestingTemplatesSchema = z
  .array(vestingTemplateSchema)
  .refine((ts) => new Set(ts.map((t) => t.key)).size === ts.length, {
    message: "Vesting template keys must be unique",
  });

/** ISO-4217 currency code. */
export const currencyCodeSchema = z
  .string()
  .regex(/^[A-Z]{3}$/, "Must be an ISO-4217 currency code");

export const companySettingsSchema = z.object({
  jurisdictionCode: z.string().min(1),
  entityType: z.string().min(1),
  functionalCurrency: currencyCodeSchema,
  locale: z.string().min(2),
  enabledModules: z.array(z.enum(MODULES)),
  vestingTemplates: vestingTemplatesSchema,
  instrumentTemplates: instrumentTemplatesSchema,
});

export type TCompanySettings = z.infer<typeof companySettingsSchema>;
