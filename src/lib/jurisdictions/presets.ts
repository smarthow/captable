/**
 * Onboarding presets per jurisdiction: what choosing a jurisdiction + entity
 * type pre-configures (share classes, instrument templates, vesting).
 */
import { BR_PRESET } from "./br/catalog";
import { CORE_INSTRUMENT_TEMPLATES, genericPack } from "./generic";
import type { EntityTypePreset } from "./shared/catalog";
import {
  type CompanyPreset,
  type JurisdictionPreset,
  buildCompanyPreset,
} from "./shared/presets";
import { US_DE_PRESET } from "./us-de/catalog";

const enabledCore = CORE_INSTRUMENT_TEMPLATES.filter((t) => t.enabled).map(
  (t) => t.code,
);

/** GENERIC: core only — one common class, no par, no authorized cap. */
export const GENERIC_PRESET: JurisdictionPreset = {
  code: genericPack.code,
  label: genericPack.label,
  functionalCurrency: genericPack.defaults.functionalCurrency,
  locale: genericPack.defaults.locale,
  instrumentTemplates: CORE_INSTRUMENT_TEMPLATES,
  vestingTemplates: genericPack.defaults.vestingTemplates,
  entityTypes: genericPack.entityTypes.map(
    (e): EntityTypePreset => ({
      ...e,
      supportsPreferred: e.equityUnit === "SHARE",
      supportsOptionPool: e.equityUnit === "SHARE",
      defaultShareClasses: [
        {
          name: e.equityUnit === "SHARE" ? "Common" : "Common Units",
          prefix: e.equityUnit === "SHARE" ? "CS" : "CU",
          classType: "COMMON",
          parValue: null,
          authorizedShares: null,
          votesPerShare: 1,
        },
      ],
      enabledInstrumentTemplates: enabledCore,
    }),
  ),
};

export const jurisdictionPresets: readonly JurisdictionPreset[] = [
  GENERIC_PRESET,
  US_DE_PRESET,
  BR_PRESET,
];

/** Preset for a jurisdiction code; unknown codes fall back to GENERIC. */
export function presetFor(code: string | null | undefined): JurisdictionPreset {
  return jurisdictionPresets.find((p) => p.code === code) ?? GENERIC_PRESET;
}

export function buildCompanyPresetFor(
  jurisdictionCode: string,
  entityType: string,
  overrides?: { functionalCurrency?: string; locale?: string },
): CompanyPreset {
  return buildCompanyPreset(presetFor(jurisdictionCode), entityType, overrides);
}
