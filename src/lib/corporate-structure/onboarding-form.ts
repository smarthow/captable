/**
 * Pure state helpers for the onboarding "jurisdiction" step: choosing a
 * jurisdiction and entity type pre-configures share classes, instrument
 * templates and vesting (see `buildCompanyPreset`). Payload matches
 * `onboardingJurisdictionSchema`.
 */
import { type SupportedLocale, resolveLocale } from "@/lib/i18n";
import type { CatalogEntityType, CatalogJurisdiction } from "./form";
import { PG_BIGINT_MAX } from "./schema";

export interface CatalogDefaultShareClass {
  name: string;
  /** Bigint as string; null when the entity type has no default cap. */
  authorizedShares: string | null;
}

export type OnboardingCatalogJurisdiction = Omit<
  CatalogJurisdiction,
  "entityTypes"
> & {
  entityTypes: readonly (CatalogEntityType & {
    defaultShareClasses: readonly CatalogDefaultShareClass[];
  })[];
};

export interface OnboardingJurisdictionState {
  jurisdictionCode: string;
  entityType: string;
  functionalCurrency: string;
  locale: SupportedLocale;
  /** Authorized shares/quotas per default class, as typed (digits). */
  authorizedShares: string[];
}

const defaultsFor = (
  j: OnboardingCatalogJurisdiction,
  entityType: string,
): string[] =>
  (
    j.entityTypes.find((e) => e.code === entityType)?.defaultShareClasses ?? []
  ).map((c) => c.authorizedShares ?? "");

/** Initial state for a jurisdiction (its first entity type and defaults). */
export function initialOnboardingJurisdiction(
  catalog: readonly OnboardingCatalogJurisdiction[],
  code: string,
): OnboardingJurisdictionState | null {
  const j = catalog.find((c) => c.code === code) ?? catalog[0];
  const entity = j?.entityTypes[0];
  if (!j || !entity) return null;
  return {
    jurisdictionCode: j.code,
    entityType: entity.code,
    functionalCurrency: j.functionalCurrency,
    locale: resolveLocale(j.locale),
    authorizedShares: defaultsFor(j, entity.code),
  };
}

/** Switching jurisdiction resets entity type, currency, locale and classes. */
export function selectJurisdiction(
  state: OnboardingJurisdictionState,
  catalog: readonly OnboardingCatalogJurisdiction[],
  code: string,
): OnboardingJurisdictionState {
  if (!catalog.some((c) => c.code === code)) return state;
  return initialOnboardingJurisdiction(catalog, code) ?? state;
}

export function selectEntityType(
  state: OnboardingJurisdictionState,
  catalog: readonly OnboardingCatalogJurisdiction[],
  entityType: string,
): OnboardingJurisdictionState {
  const j = catalog.find((c) => c.code === state.jurisdictionCode);
  if (!j?.entityTypes.some((e) => e.code === entityType)) return state;
  return {
    ...state,
    entityType,
    authorizedShares: defaultsFor(j, entityType),
  };
}

export function setAuthorizedShares(
  state: OnboardingJurisdictionState,
  index: number,
  value: string,
): OnboardingJurisdictionState {
  const next = [...state.authorizedShares];
  next[index] = value.replace(/[^\d]/g, "");
  return { ...state, authorizedShares: next };
}

/**
 * Indexes of classes whose authorized amount is missing, zero or above the
 * Postgres BIGINT maximum.
 */
export function missingAuthorized(
  state: OnboardingJurisdictionState,
): number[] {
  return state.authorizedShares.flatMap((v, i) =>
    /^\d+$/.test(v) && BigInt(v) > 0n && BigInt(v) <= PG_BIGINT_MAX ? [] : [i],
  );
}

export function currencyInvalid(state: OnboardingJurisdictionState): boolean {
  return !/^[A-Z]{3}$/.test(state.functionalCurrency.trim().toUpperCase());
}

/** A jurisdiction was chosen (catalog loaded) and every field is valid. */
export function isOnboardingReady(
  state: OnboardingJurisdictionState | null,
): state is OnboardingJurisdictionState {
  return (
    state !== null &&
    missingAuthorized(state).length === 0 &&
    !currencyInvalid(state)
  );
}

/** Payload for `onboarding.onboard` (`jurisdiction`). */
export function toOnboardingJurisdictionInput(
  state: OnboardingJurisdictionState,
) {
  return {
    jurisdictionCode: state.jurisdictionCode,
    entityType: state.entityType,
    functionalCurrency: state.functionalCurrency.trim().toUpperCase(),
    locale: state.locale,
    authorizedShares: state.authorizedShares,
  };
}
