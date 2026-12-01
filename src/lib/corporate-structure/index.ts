import { Decimal } from "@/lib/captable/decimal";
import {
  MODULES,
  type TCompanySettings,
  currencyCodeSchema,
  instrumentTemplatesSchema,
  vestingTemplatesSchema,
} from "@/lib/company-settings";
import { SUPPORTED_LOCALES } from "@/lib/i18n";
import { getPack, hasPack } from "@/lib/jurisdictions";
import type { CompanyPreset } from "@/lib/jurisdictions/shared/presets";
/**
 * Corporate structure settings: input validation and pure helpers shared by
 * the tRPC router, the onboarding flow and the settings page.
 */
import { z } from "zod";

const percentString = z
  .string()
  .trim()
  .regex(/^\d{1,3}(\.\d{1,6})?$/, "Use a percentage such as 60 or 62.5")
  .refine((v) => new Decimal(v).lessThanOrEqualTo(100), "Maximum is 100%");

const settingsFields = {
  jurisdictionCode: z.string().min(1),
  entityType: z.string().min(1),
  functionalCurrency: currencyCodeSchema,
  locale: z.enum(SUPPORTED_LOCALES),
  enabledModules: z.array(z.enum(MODULES)),
  vestingTemplates: vestingTemplatesSchema,
  instrumentTemplates: instrumentTemplatesSchema,
};

/** Entity type and instrument templates must be offered by the pack. */
function refinePack(
  v: {
    jurisdictionCode: string;
    entityType: string;
    instrumentTemplates?: { code: string }[];
  },
  ctx: z.RefinementCtx,
) {
  if (!hasPack(v.jurisdictionCode)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["jurisdictionCode"],
      message: `Unknown jurisdiction ${v.jurisdictionCode}`,
    });
    return;
  }
  const pack = getPack(v.jurisdictionCode);
  if (!pack.entityTypes.some((e) => e.code === v.entityType)) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ["entityType"],
      message: `${v.entityType} is not an entity type of ${pack.code}`,
    });
  }
  const offered = new Set(pack.instrumentTypes.map((i) => i.code));
  (v.instrumentTemplates ?? []).forEach((t, i) => {
    if (!offered.has(t.code)) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["instrumentTemplates", i, "code"],
        message: `${t.code} is not offered by ${pack.code}`,
      });
    }
  });
}

export const corporateStructureInputSchema = z
  .object({
    ...settingsFields,
    parentCompanyId: z.string().min(1).nullable(),
    /** Parent's ownership as a percentage string, e.g. "60". */
    parentOwnershipPercent: percentString.nullable(),
  })
  .superRefine((v, ctx) => {
    refinePack(v, ctx);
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

/** Onboarding: jurisdiction + entity type and authorized amount per class. */
export const onboardingJurisdictionSchema = z
  .object({
    jurisdictionCode: z.string().min(1),
    entityType: z.string().min(1),
    functionalCurrency: currencyCodeSchema,
    locale: z.enum(SUPPORTED_LOCALES),
    /** Authorized shares/quotas per default class (bigint as string). */
    authorizedShares: z.array(z.string().regex(/^\d+$/, "Whole number")),
  })
  .superRefine((v, ctx) => refinePack(v, ctx));

export type OnboardingJurisdictionInput = z.infer<
  typeof onboardingJurisdictionSchema
>;

export const percentToFraction = (percent: string | null) =>
  percent === null ? null : new Decimal(percent).dividedBy(100);

export const fractionToPercent = (
  fraction: { toString(): string } | null | undefined,
) =>
  fraction === null || fraction === undefined
    ? null
    : new Decimal(fraction.toString()).times(100).toDecimalPlaces(6).toString();

export class GroupStructureError extends Error {
  override name = "GroupStructureError";
}

/**
 * A company cannot be its own ancestor. `parentOf` returns the current parent
 * of a company (null for a root). Throws on self-reference or cycles.
 */
export function assertNoGroupCycle(
  companyId: string,
  parentCompanyId: string | null,
  parentOf: ReadonlyMap<string, string | null>,
  maxDepth = 32,
): void {
  let current = parentCompanyId;
  for (let depth = 0; current; depth++) {
    if (current === companyId) {
      throw new GroupStructureError(
        "A company cannot be its own parent or ancestor.",
      );
    }
    if (depth >= maxDepth) {
      throw new GroupStructureError("Group structure is too deep.");
    }
    current = parentOf.get(current) ?? null;
  }
}

type Comparable = Record<string, unknown>;

/** Names of top-level fields whose values differ (for the audit summary). */
export function changedFields(before: Comparable, after: Comparable): string[] {
  const norm = (v: unknown) =>
    JSON.stringify(v, (_k, x) =>
      typeof x === "bigint" || x instanceof Decimal ? x.toString() : x,
    );
  return Object.keys(after).filter((k) => norm(before[k]) !== norm(after[k]));
}

export interface ShareClassSeed {
  idx: number;
  name: string;
  classType: "COMMON" | "PREFERRED";
  prefix: "CS" | "PS";
  certificatePrefix: string;
  initialSharesAuthorized: bigint;
  votesPerShare: number;
  parValue: Decimal;
  pricePerShare: Decimal;
  currency: string;
  seniority: number;
  boardApprovalDate: Date;
  stockholderApprovalDate: Date;
  liquidationPreferenceMultiple: Decimal;
  participationCapMultiple: Decimal;
}

/**
 * Share classes to create for an onboarding preset. `authorizedShares[i]`
 * applies to `preset.shareClasses[i]` and falls back to the preset default.
 */
export function shareClassSeeds(
  preset: CompanyPreset,
  opts: { authorizedShares: readonly string[]; approvalDate: Date },
): ShareClassSeed[] {
  return preset.shareClasses.map((c, i) => {
    const authorized = opts.authorizedShares[i] ?? c.authorizedShares;
    if (!authorized || BigInt(authorized) <= 0n) {
      throw new GroupStructureError(
        `Enter the authorized ${preset.equityUnit.toLowerCase()}s for ${
          c.name
        }.`,
      );
    }
    const par = new Decimal(c.parValue ?? 0);
    return {
      idx: i + 1,
      name: c.name,
      classType: c.classType,
      prefix: c.classType === "PREFERRED" ? "PS" : "CS",
      certificatePrefix: c.prefix,
      initialSharesAuthorized: BigInt(authorized),
      votesPerShare: c.votesPerShare,
      parValue: par,
      pricePerShare: par,
      currency: preset.settings.functionalCurrency,
      seniority: 1,
      boardApprovalDate: opts.approvalDate,
      stockholderApprovalDate: opts.approvalDate,
      liquidationPreferenceMultiple: new Decimal(1),
      participationCapMultiple: new Decimal(0),
    };
  });
}

/** Settings as stored, from a validated input. */
export function toSettings(
  input: Pick<CorporateStructureInput, keyof typeof settingsFields>,
): TCompanySettings {
  return {
    jurisdictionCode: input.jurisdictionCode,
    entityType: input.entityType,
    functionalCurrency: input.functionalCurrency,
    locale: input.locale,
    enabledModules: input.enabledModules,
    vestingTemplates: input.vestingTemplates,
    instrumentTemplates: input.instrumentTemplates,
  };
}
