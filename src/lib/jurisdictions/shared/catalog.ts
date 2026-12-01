/**
 * Onboarding catalog: entity types, default share classes, instrument
 * templates and vesting templates a jurisdiction offers.
 *
 * `InstrumentTemplate`, `InstrumentKind` and `VestingTemplate` mirror the
 * engine contract in `src/lib/captable/types.ts` (swap for imports once it
 * merges); conversion math lives in the engine and
 * templates only select a conversion method and default terms.
 */

export type SecurityKind =
  | "SHARE"
  | "OPTION"
  | "SAFE"
  | "CONVERTIBLE_NOTE"
  | "WARRANT";

export type InstrumentKind =
  | "SAFE_POST_MONEY"
  | "SAFE_PRE_MONEY"
  | "SAFE_MFN"
  | "CONVERTIBLE_NOTE"
  | "KISS"
  | "BR_MUTUO"
  | "BR_INVESTIMENTO_ANJO";

export interface InstrumentTemplate {
  /** Stable key referenced by Safe/ConvertibleNote.instrumentTemplateKey. */
  key: string;
  kind: InstrumentKind;
  label: string;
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
  kind: InstrumentKind;
  label: string;
  securityKind: SecurityKind;
}

export interface VestingTemplate {
  key: string;
  label: string;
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
  /** Keys of the pack's instrument templates enabled by default. */
  enabledInstrumentTemplates: string[];
}

/** Market default: 48 months with a 12-month cliff, monthly thereafter. */
export const STANDARD_VESTING_TEMPLATES: VestingTemplate[] = [
  {
    key: "standard-48-12",
    label: "4 years, 1-year cliff, monthly",
    vestingMonths: 48,
    cliffMonths: 12,
    frequencyMonths: 1,
    acceleration: "NONE",
  },
  {
    key: "standard-48-12-double-trigger",
    label: "4 years, 1-year cliff, monthly, double-trigger acceleration",
    vestingMonths: 48,
    cliffMonths: 12,
    frequencyMonths: 1,
    acceleration: "DOUBLE_TRIGGER",
  },
  {
    key: "monthly-48-no-cliff",
    label: "4 years, no cliff, monthly",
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
    enabled: entity.enabledInstrumentTemplates.includes(t.key),
  }));
}
