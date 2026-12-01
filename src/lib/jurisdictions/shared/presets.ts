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

export const DEFAULT_ENABLED_MODULES = [
  "captable",
  "securities",
  "fundraise",
  "transactions",
  "reports",
] as const;

export interface CompanyPreset {
  settings: {
    jurisdictionCode: string;
    entityType: string;
    functionalCurrency: string;
    locale: string;
    enabledModules: string[];
    vestingTemplates: VestingTemplate[];
    instrumentTemplates: InstrumentTemplate[];
  };
  shareClasses: DefaultShareClass[];
  equityUnit: EntityTypePreset["equityUnit"];
  supportsOptionPool: boolean;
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

  // Units/quotas without an option pool do not use the option-plan module
  // templates, but vesting templates still apply to restricted grants.
  const vesting = [...(preset.vestingTemplates ?? STANDARD_VESTING_TEMPLATES)];

  return {
    settings: {
      jurisdictionCode: preset.code,
      entityType: entity.code,
      functionalCurrency: (
        overrides.functionalCurrency ?? preset.functionalCurrency
      ).toUpperCase(),
      locale: overrides.locale ?? preset.locale,
      enabledModules: [...DEFAULT_ENABLED_MODULES],
      vestingTemplates: vesting,
      instrumentTemplates: templatesForEntity(
        preset.instrumentTemplates,
        entity,
      ),
    },
    shareClasses: entity.defaultShareClasses.map((c) => ({ ...c })),
    equityUnit: entity.equityUnit,
    supportsOptionPool: entity.supportsOptionPool,
  };
}
