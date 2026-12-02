/**
 * Onboarding catalog: entity types, default share classes, instrument
 * templates and vesting templates a jurisdiction offers.
 *
 * `InstrumentTemplate`, `InstrumentTypeDef` and `VestingTemplate` mirror the
 * engine contract in `src/lib/captable/types.ts` (swapped for imports once it
 * merges). Conversion math lives in the engine; templates only select a
 * conversion method and default terms.
 */

export type SecurityKind =
  | "SHARE"
  | "OPTION"
  | "SAFE"
  | "CONVERTIBLE_NOTE"
  | "WARRANT";

export type ConversionMethod =
  | "POST_MONEY_SAFE"
  | "PRE_MONEY_SAFE"
  | "MFN_SAFE"
  | "CONVERTIBLE_NOTE";

export interface InstrumentTemplate {
  /** Template code, e.g. "POST_MONEY_SAFE", "BR_MUTUO_CONVERSIVEL". */
  code: string;
  name: string;
  /** Ledger security kind the instrument is recorded as. */
  kind: SecurityKind;
  /** Conversion formula used by the engine. */
  method: ConversionMethod;
  enabled: boolean;
  /** Decimal strings; rates as fractions. */
  defaults?: {
    valuationCap?: string;
    discountRate?: string;
    interestRate?: string;
    interestMethod?: "SIMPLE" | "COMPOUND";
    termMonths?: number;
    proRata?: boolean;
  };
}

export interface InstrumentTypeDef {
  /** Instrument template code. */
  code: string;
  label: string;
  kind: SecurityKind;
}

export interface VestingTemplate {
  id: string;
  name: string;
  vestingMonths: number;
  cliffMonths: number;
  frequencyMonths: number;
  acceleration?: "NONE" | "SINGLE_TRIGGER" | "DOUBLE_TRIGGER";
}

export interface DefaultShareClass {
  name: string;
  prefix: string;
  classType: "COMMON" | "PREFERRED";
  /** Decimal string; `null` for no-par shares and units. */
  parValue: string | null;
  /** Bigint as string; `null` when the entity type has no authorized cap. */
  authorizedShares: string | null;
  votesPerShare: number;
}

export interface EntityTypePreset {
  /** Stored in CompanySettings.entityType. */
  code: string;
  label: string;
  /** Corporations issue shares, Ltdas issue quotas, LLCs issue units. */
  equityUnit: "SHARE" | "QUOTA" | "UNIT";
  supportsPreferred: boolean;
  supportsOptionPool: boolean;
  defaultShareClasses: DefaultShareClass[];
  /** Codes of the pack's instrument templates enabled by default. */
  enabledInstrumentTemplates: string[];
}

/** Market default: 48 months with a 12-month cliff, monthly thereafter. */
export const STANDARD_VESTING_TEMPLATES: VestingTemplate[] = [
  {
    id: "standard-48-12",
    name: "4 years, 1-year cliff, monthly",
    vestingMonths: 48,
    cliffMonths: 12,
    frequencyMonths: 1,
    acceleration: "NONE",
  },
  {
    id: "standard-48-12-double-trigger",
    name: "4 years, 1-year cliff, monthly, double-trigger acceleration",
    vestingMonths: 48,
    cliffMonths: 12,
    frequencyMonths: 1,
    acceleration: "DOUBLE_TRIGGER",
  },
  {
    id: "monthly-48-no-cliff",
    name: "4 years, no cliff, monthly",
    vestingMonths: 48,
    cliffMonths: 0,
    frequencyMonths: 1,
    acceleration: "NONE",
  },
];

/** Instrument templates of a pack with the entity type's enablement applied. */
export function templatesForEntity(
  all: readonly InstrumentTemplate[],
  entity: EntityTypePreset,
): InstrumentTemplate[] {
  return all.map((t) => ({
    ...t,
    enabled: entity.enabledInstrumentTemplates.includes(t.code),
  }));
}
