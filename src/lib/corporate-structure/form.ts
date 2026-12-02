/**
 * Pure state helpers for the Corporate structure settings form. The React
 * component only renders and calls these; no business logic lives in it.
 */
import type { InstrumentTemplate, VestingTemplate } from "@/lib/captable/types";
import type { TCompanySettings, TModule } from "@/lib/company-settings";
import { type MessageKey, resolveLocale } from "@/lib/i18n";

export interface CatalogEntityType {
  code: string;
  label: string;
  equityUnit: "SHARE" | "QUOTA" | "UNIT";
  /** Template codes the entity type enables by default (preset). */
  enabledInstrumentTemplates?: readonly string[];
}

export interface CatalogJurisdiction {
  code: string;
  label: string;
  functionalCurrency: string;
  locale: string;
  entityTypes: readonly CatalogEntityType[];
  instrumentTemplates: readonly InstrumentTemplate[];
}

export interface CorporateStructureFormState extends TCompanySettings {
  parentCompanyId: string | null;
  /** Percentage as typed, e.g. "60" or "62.5"; empty when unknown. */
  parentOwnershipPercent: string;
}

export function toFormState(data: {
  settings: TCompanySettings;
  group: {
    parentCompanyId: string | null;
    parentOwnershipPercent: string | null;
  };
}): CorporateStructureFormState {
  return {
    ...data.settings,
    enabledModules: [...data.settings.enabledModules],
    vestingTemplates: data.settings.vestingTemplates.map((t) => ({ ...t })),
    instrumentTemplates: data.settings.instrumentTemplates.map((t) => ({
      ...t,
    })),
    parentCompanyId: data.group.parentCompanyId,
    parentOwnershipPercent: data.group.parentOwnershipPercent ?? "",
  };
}

/** Payload for `companySettings.update`. */
export function toUpdateInput(state: CorporateStructureFormState) {
  const percent = state.parentOwnershipPercent.trim();
  return {
    jurisdictionCode: state.jurisdictionCode,
    entityType: state.entityType,
    functionalCurrency: state.functionalCurrency.trim().toUpperCase(),
    locale: resolveLocale(state.locale),
    enabledModules: state.enabledModules,
    vestingTemplates: state.vestingTemplates,
    instrumentTemplates: state.instrumentTemplates,
    parentCompanyId: state.parentCompanyId,
    parentOwnershipPercent: state.parentCompanyId && percent ? percent : null,
  };
}

/**
 * Applies an entity type's default template toggles (as onboarding does);
 * without defaults in the catalog the current toggles are kept.
 */
function withEntityDefaults(
  templates: readonly InstrumentTemplate[],
  entity: CatalogEntityType | undefined,
): InstrumentTemplate[] {
  const enabled = entity?.enabledInstrumentTemplates;
  return templates.map((t) =>
    enabled ? { ...t, enabled: enabled.includes(t.code) } : { ...t },
  );
}

/**
 * Switching jurisdiction offers that pack's entity types and instrument
 * templates, enabled per the first entity type's defaults (or keeping the
 * current toggles for codes both packs offer). Currency and locale stay as
 * chosen by the user.
 */
export function changeJurisdiction(
  state: CorporateStructureFormState,
  catalog: readonly CatalogJurisdiction[],
  code: string,
): CorporateStructureFormState {
  const j = catalog.find((c) => c.code === code);
  if (!j) return state;
  const entity = j.entityTypes[0];
  const current = new Map(state.instrumentTemplates.map((t) => [t.code, t]));
  const kept = j.instrumentTemplates.map((t) => {
    const existing = current.get(t.code);
    return existing ? { ...t, enabled: existing.enabled } : { ...t };
  });
  return {
    ...state,
    jurisdictionCode: j.code,
    entityType: entity?.code ?? state.entityType,
    instrumentTemplates: withEntityDefaults(kept, entity),
  };
}

/** Entity type change re-applies that entity's default templates. */
export function changeEntityType(
  state: CorporateStructureFormState,
  catalog: readonly CatalogJurisdiction[],
  entityType: string,
): CorporateStructureFormState {
  const entity = catalog
    .find((c) => c.code === state.jurisdictionCode)
    ?.entityTypes.find((e) => e.code === entityType);
  if (!entity) return state;
  return {
    ...state,
    entityType,
    instrumentTemplates: withEntityDefaults(state.instrumentTemplates, entity),
  };
}

export function toggleModule(
  state: CorporateStructureFormState,
  module: TModule,
  enabled: boolean,
): CorporateStructureFormState {
  const others = state.enabledModules.filter((m) => m !== module);
  return { ...state, enabledModules: enabled ? [...others, module] : others };
}

export function toggleInstrument(
  state: CorporateStructureFormState,
  code: string,
  enabled: boolean,
): CorporateStructureFormState {
  return {
    ...state,
    instrumentTemplates: state.instrumentTemplates.map((t) =>
      t.code === code ? { ...t, enabled } : t,
    ),
  };
}

/** Adds a template with the market default (48 months, 12-month cliff). */
export function addVestingTemplate(
  state: CorporateStructureFormState,
  name: string,
): CorporateStructureFormState {
  const ids = new Set(state.vestingTemplates.map((t) => t.id));
  let n = state.vestingTemplates.length + 1;
  while (ids.has(`custom-${n}`)) n++;
  return {
    ...state,
    vestingTemplates: [
      ...state.vestingTemplates,
      {
        id: `custom-${n}`,
        name,
        vestingMonths: 48,
        cliffMonths: 12,
        frequencyMonths: 1,
        acceleration: "NONE",
      },
    ],
  };
}

export function updateVestingTemplate(
  state: CorporateStructureFormState,
  id: string,
  patch: Partial<Omit<VestingTemplate, "id">>,
): CorporateStructureFormState {
  return {
    ...state,
    vestingTemplates: state.vestingTemplates.map((t) =>
      t.id === id ? { ...t, ...patch } : t,
    ),
  };
}

export type VestingMonthsField =
  | "vestingMonths"
  | "cliffMonths"
  | "frequencyMonths";

/** Sets a month field from raw input text. */
export function setVestingMonths(
  state: CorporateStructureFormState,
  id: string,
  field: VestingMonthsField,
  value: string,
): CorporateStructureFormState {
  const patch: Partial<VestingTemplate> = {};
  patch[field] = parseMonths(value);
  return updateVestingTemplate(state, id, patch);
}

/** Removes a template; at least one is always kept. */
export function removeVestingTemplate(
  state: CorporateStructureFormState,
  id: string,
): CorporateStructureFormState {
  if (state.vestingTemplates.length <= 1) return state;
  return {
    ...state,
    vestingTemplates: state.vestingTemplates.filter((t) => t.id !== id),
  };
}

/** Parses a whole number of months typed in an input. */
export function parseMonths(value: string): number {
  const n = Number.parseInt(value, 10);
  return Number.isFinite(n) && n >= 0 ? n : 0;
}

/** Client-side hints; the server validates again. */
export function vestingTemplateIssues(t: VestingTemplate): MessageKey[] {
  const issues: MessageKey[] = [];
  if (!t.name.trim()) issues.push("corporateStructure.vesting.nameRequired");
  if (t.frequencyMonths < 1)
    issues.push("corporateStructure.vesting.frequencyMin");
  if (t.cliffMonths > t.vestingMonths)
    issues.push("corporateStructure.vesting.cliffExceedsTotal");
  return issues;
}

const PERCENT = /^\d{1,3}(\.\d{1,6})?$/;

/** Form-level hints (currency, ownership %); the server validates again. */
export function formIssues(state: CorporateStructureFormState): {
  currency: MessageKey | null;
  ownership: MessageKey | null;
} {
  const currency = /^[A-Z]{3}$/.test(state.functionalCurrency.trim())
    ? null
    : "corporateStructure.currency.invalid";
  const pct = state.parentOwnershipPercent.trim();
  const ownership =
    state.parentCompanyId && pct && (!PERCENT.test(pct) || Number(pct) > 100)
      ? "corporateStructure.group.ownershipInvalid"
      : null;
  return { currency, ownership };
}

export function hasFormIssues(state: CorporateStructureFormState): boolean {
  const f = formIssues(state);
  return (
    !!f.currency ||
    !!f.ownership ||
    state.vestingTemplates.some((t) => vestingTemplateIssues(t).length)
  );
}
