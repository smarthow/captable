import type { TModule } from "../../company-settings";
import { type SupportedLocale, resolveLocale } from "../../i18n";
import {
  type DefaultShareClass,
  type EntityTypePreset,
  type InstrumentTemplate,
  STANDARD_VESTING_TEMPLATES,
  type VestingTemplate,
  templatesForEntity,
} from "./catalog";

/** What a jurisdiction offers at onboarding. */
export interface JurisdictionPreset {
  code: string;
  label: string;
  functionalCurrency: string;
  locale: string;
  entityTypes: readonly EntityTypePreset[];
  instrumentTemplates: readonly InstrumentTemplate[];
  vestingTemplates?: readonly VestingTemplate[];
}

export const DEFAULT_ENABLED_MODULES: readonly TModule[] = [
  "captable",
  "securities",
  "fundraise",
  "transactions",
  "reports",
];

export interface CompanyPreset {
  settings: {
    jurisdictionCode: string;
    entityType: string;
    functionalCurrency: string;
    locale: SupportedLocale;
    enabledModules: TModule[];
    vestingTemplates: VestingTemplate[];
    instrumentTemplates: InstrumentTemplate[];
  };
  shareClasses: DefaultShareClass[];
  equityUnit: EntityTypePreset["equityUnit"];
  supportsOptionPool: boolean;
}

export class InvalidCurrencyError extends Error {
  constructor(currency: string) {
    super(`"${currency}" is not an ISO-4217 currency code.`);
    this.name = "InvalidCurrencyError";
  }
}

export class UnknownEntityTypeError extends Error {
  constructor(jurisdiction: string, entityType: string) {
    super(`Entity type "${entityType}" is not offered by ${jurisdiction}.`);
    this.name = "UnknownEntityTypeError";
  }
}

/**
 * Builds the initial company configuration for a jurisdiction + entity type:
 * functional currency, locale, default share classes, instrument templates
 * (enabled per entity type) and vesting templates (market default 48/12).
 * Overrides let onboarding keep user-picked currency/locale.
 */
export function buildCompanyPreset(
  preset: JurisdictionPreset,
  entityType: string,
  overrides: { functionalCurrency?: string; locale?: string } = {},
): CompanyPreset {
  const entity = preset.entityTypes.find((e) => e.code === entityType);
  if (!entity) throw new UnknownEntityTypeError(preset.code, entityType);

  const currency = (overrides.functionalCurrency ?? preset.functionalCurrency)
    .trim()
    .toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency)) throw new InvalidCurrencyError(currency);

  // Deep copies: callers may edit the result (e.g. onboarding) and must never
  // mutate the module-level defaults shared by every tenant.
  return {
    settings: {
      jurisdictionCode: preset.code,
      entityType: entity.code,
      functionalCurrency: currency,
      locale: resolveLocale(overrides.locale ?? preset.locale),
      enabledModules: [...DEFAULT_ENABLED_MODULES],
      vestingTemplates: structuredClone([
        ...(preset.vestingTemplates ?? STANDARD_VESTING_TEMPLATES),
      ]),
      instrumentTemplates: structuredClone(
        templatesForEntity(preset.instrumentTemplates, entity),
      ),
    },
    shareClasses: structuredClone(entity.defaultShareClasses),
    equityUnit: entity.equityUnit,
    supportsOptionPool: entity.supportsOptionPool,
  };
}
