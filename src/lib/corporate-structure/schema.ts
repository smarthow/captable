/**
 * Client-safe corporate structure schemas and errors: no jurisdiction packs,
 * no decimal.js, so forms (settings page, onboarding) can import them without
 * pulling server code into the browser bundle. Checks that need the packs
 * (entity types and templates offered) run on the server in
 * `@/lib/corporate-structure` (`assertOfferedByPack`).
 */
import {
  MODULES,
  currencyCodeSchema,
  instrumentTemplatesSchema,
  vestingTemplatesSchema,
} from "@/lib/company-settings";
import { SUPPORTED_LOCALES } from "@/lib/i18n";
import { z } from "zod";

/** Postgres BIGINT upper bound (authorized shares are stored as BIGINT). */
export const PG_BIGINT_MAX = 9_223_372_036_854_775_807n;

/**
 * Typed errors; `code` doubles as the i18n message key so the UI can show
 * the localized text (en-US / pt-BR).
 */
export const CORPORATE_STRUCTURE_ERRORS = {
  "corporateStructure.error.lockedFields":
    "Jurisdiction, entity type and functional currency cannot change once the company has securities or ledger transactions; a data migration is required.",
  "corporateStructure.error.parentForbidden":
    "You need permission to update company settings in the parent company too.",
  "corporateStructure.error.groupCycle":
    "A company cannot be its own parent or ancestor.",
  "corporateStructure.error.groupTooDeep": "Group structure is too deep.",
  "corporateStructure.error.unknownJurisdiction": "Unknown jurisdiction.",
  "corporateStructure.error.entityTypeNotOffered":
    "This entity type is not available in the chosen jurisdiction.",
  "corporateStructure.error.templateNotOffered":
    "An instrument template is not available in the chosen jurisdiction.",
  "corporateStructure.error.authorizedRequired":
    "Enter the authorized shares or quotas for every default class.",
  "corporateStructure.error.conflict":
    "The company settings changed at the same time. Please try again.",
} as const;

export type CorporateStructureErrorCode =
  keyof typeof CORPORATE_STRUCTURE_ERRORS;

export class CorporateStructureError extends Error {
  override name = "CorporateStructureError";
  constructor(
    public readonly code: CorporateStructureErrorCode,
    public readonly params: Record<string, string> = {},
  ) {
    super(CORPORATE_STRUCTURE_ERRORS[code]);
  }
}

export const isCorporateStructureErrorCode = (
  v: string,
): v is CorporateStructureErrorCode => v in CORPORATE_STRUCTURE_ERRORS;

const percentString = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,6})?$/, "Use a percentage such as 60 or 62.5")
  // At most 3 integer + 6 decimal digits: exact enough as a JS number.
  .refine((v) => Number(v) <= 100, "Maximum is 100%");

const enabledModulesSchema = z
  .array(z.enum(MODULES))
  .transform((ms) => [...new Set(ms)])
  .refine((ms) => ms.includes("captable"), {
    message: "The cap table module cannot be disabled",
  });

const vestingWithCliffRule = vestingTemplatesSchema.superRefine((ts, ctx) => {
  ts.forEach((t, i) => {
    if (t.cliffMonths > t.vestingMonths) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: [i, "cliffMonths"],
        message: "The cliff cannot be longer than the vesting period",
      });
    }
  });
});

export const settingsFields = {
  jurisdictionCode: z.string().min(1),
  entityType: z.string().min(1),
  functionalCurrency: currencyCodeSchema,
  locale: z.enum(SUPPORTED_LOCALES),
  enabledModules: enabledModulesSchema,
  vestingTemplates: vestingWithCliffRule,
  instrumentTemplates: instrumentTemplatesSchema,
};

export const corporateStructureInputSchema = z
  .object({
    ...settingsFields,
    parentCompanyId: z.string().min(1).nullable(),
    /** Parent's ownership as a percentage string, e.g. "60". */
    parentOwnershipPercent: percentString.nullable(),
  })
  .superRefine((v, ctx) => {
    if (!v.parentCompanyId && v.parentOwnershipPercent) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["parentOwnershipPercent"],
        message: "Choose a parent company first",
      });
    }
  });

export type CorporateStructureInput = z.infer<
  typeof corporateStructureInputSchema
>;

const authorizedAmount = z
  .string()
  // One check (no separate regex): zod would still run a later refine after
  // a failed regex, and BigInt("1.5") throws.
  .refine(
    (v) => /^\d+$/.test(v) && BigInt(v) > 0n && BigInt(v) <= PG_BIGINT_MAX,
    "Enter a whole number between 1 and 9,223,372,036,854,775,807",
  );

/** Onboarding: jurisdiction + entity type and authorized amount per class. */
export const onboardingJurisdictionSchema = z.object({
  jurisdictionCode: z.string().min(1),
  entityType: z.string().min(1),
  functionalCurrency: currencyCodeSchema,
  locale: z.enum(SUPPORTED_LOCALES),
  /** Authorized shares/quotas per default class (bigint as string). */
  authorizedShares: z.array(authorizedAmount),
});

export type OnboardingJurisdictionInput = z.infer<
  typeof onboardingJurisdictionSchema
>;
