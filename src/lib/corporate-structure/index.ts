/**
 * Corporate structure settings: server-side helpers shared by the tRPC router,
 * the onboarding flow and the services. Client code must import
 * `@/lib/corporate-structure/schema` instead (this module pulls in the
 * jurisdiction packs and decimal.js).
 */
import { Decimal } from "@/lib/captable/decimal";
import type { TCompanySettings } from "@/lib/company-settings";
import { getPack, hasPack } from "@/lib/jurisdictions";
import type { CompanyPreset } from "@/lib/jurisdictions/shared/presets";
import {
  CorporateStructureError,
  type CorporateStructureInput,
  type settingsFields,
} from "./schema";

export * from "./schema";

/** @deprecated use CorporateStructureError */
export { CorporateStructureError as GroupStructureError } from "./schema";

/**
 * The jurisdiction must exist and offer the entity type and every instrument
 * template (server-side: needs the packs).
 */
export function assertOfferedByPack(v: {
  jurisdictionCode: string;
  entityType: string;
  instrumentTemplates?: readonly { code: string }[];
}): void {
  if (!hasPack(v.jurisdictionCode)) {
    throw new CorporateStructureError(
      "corporateStructure.error.unknownJurisdiction",
      { jurisdictionCode: v.jurisdictionCode },
    );
  }
  const pack = getPack(v.jurisdictionCode);
  if (!pack.entityTypes.some((e) => e.code === v.entityType)) {
    throw new CorporateStructureError(
      "corporateStructure.error.entityTypeNotOffered",
      { entityType: v.entityType },
    );
  }
  const offered = new Set(pack.instrumentTypes.map((i) => i.code));
  const missing = (v.instrumentTemplates ?? []).find(
    (t) => !offered.has(t.code),
  );
  if (missing) {
    throw new CorporateStructureError(
      "corporateStructure.error.templateNotOffered",
      { code: missing.code },
    );
  }
}

export const percentToFraction = (percent: string | null) =>
  percent === null ? null : new Decimal(percent).dividedBy(100);

export const fractionToPercent = (
  fraction: { toString(): string } | null | undefined,
) =>
  fraction === null || fraction === undefined
    ? null
    : new Decimal(fraction.toString()).times(100).toDecimalPlaces(6).toString();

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
      throw new CorporateStructureError("corporateStructure.error.groupCycle");
    }
    if (depth >= maxDepth) {
      throw new CorporateStructureError(
        "corporateStructure.error.groupTooDeep",
      );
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
      throw new CorporateStructureError(
        "corporateStructure.error.authorizedRequired",
        { className: c.name, unit: preset.equityUnit.toLowerCase() },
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
