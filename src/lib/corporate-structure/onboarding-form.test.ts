import { describe, expect, test } from "vitest";
import {
  type OnboardingCatalogJurisdiction,
  currencyInvalid,
  initialOnboardingJurisdiction,
  isOnboardingReady,
  missingAuthorized,
  selectEntityType,
  selectJurisdiction,
  setAuthorizedShares,
  toOnboardingJurisdictionInput,
} from "./onboarding-form";
import { PG_BIGINT_MAX } from "./schema";

const catalog: OnboardingCatalogJurisdiction[] = [
  {
    code: "US-DE",
    label: "United States – Delaware",
    functionalCurrency: "USD",
    locale: "en-US",
    entityTypes: [
      {
        code: "C_CORP",
        label: "C corporation",
        equityUnit: "SHARE",
        defaultShareClasses: [
          { name: "Common Stock", authorizedShares: "10000000" },
        ],
      },
      {
        code: "LLC",
        label: "LLC",
        equityUnit: "UNIT",
        defaultShareClasses: [{ name: "Common Units", authorizedShares: null }],
      },
    ],
    instrumentTemplates: [],
  },
  {
    code: "BR",
    label: "Brasil",
    functionalCurrency: "BRL",
    locale: "pt-BR",
    entityTypes: [
      {
        code: "LTDA",
        label: "Ltda",
        equityUnit: "QUOTA",
        defaultShareClasses: [{ name: "Quotas", authorizedShares: null }],
      },
    ],
    instrumentTemplates: [],
  },
];

describe("onboarding jurisdiction step", () => {
  test("starts from the jurisdiction defaults", () => {
    expect(initialOnboardingJurisdiction(catalog, "US-DE")).toEqual({
      jurisdictionCode: "US-DE",
      entityType: "C_CORP",
      functionalCurrency: "USD",
      locale: "en-US",
      authorizedShares: ["10000000"],
    });
    expect(initialOnboardingJurisdiction(catalog, "XX")?.jurisdictionCode).toBe(
      "US-DE",
    );
    expect(initialOnboardingJurisdiction([], "US-DE")).toBeNull();
  });

  test("switching jurisdiction applies its currency, locale and classes", () => {
    const us = initialOnboardingJurisdiction(catalog, "US-DE");
    if (!us) throw new Error("fixture");
    const br = selectJurisdiction(us, catalog, "BR");
    expect(br).toMatchObject({
      jurisdictionCode: "BR",
      entityType: "LTDA",
      functionalCurrency: "BRL",
      locale: "pt-BR",
      authorizedShares: [""],
    });
    expect(selectJurisdiction(us, catalog, "XX")).toBe(us);
  });

  test("entity types reset the authorized amounts", () => {
    const us = initialOnboardingJurisdiction(catalog, "US-DE");
    if (!us) throw new Error("fixture");
    const llc = selectEntityType(us, catalog, "LLC");
    expect(llc.authorizedShares).toEqual([""]);
    expect(missingAuthorized(llc)).toEqual([0]);
    expect(selectEntityType(us, catalog, "LTDA")).toBe(us);
  });

  test("authorized amounts accept digits only and must be positive", () => {
    const us = initialOnboardingJurisdiction(catalog, "US-DE");
    if (!us) throw new Error("fixture");
    expect(missingAuthorized(us)).toEqual([]);
    const typed = setAuthorizedShares(us, 0, "1.000.000");
    expect(typed.authorizedShares).toEqual(["1000000"]);
    expect(missingAuthorized(setAuthorizedShares(us, 0, "0"))).toEqual([0]);
  });

  test("builds the onboarding payload", () => {
    const us = initialOnboardingJurisdiction(catalog, "US-DE");
    if (!us) throw new Error("fixture");
    expect(
      toOnboardingJurisdictionInput({ ...us, functionalCurrency: " eur " }),
    ).toEqual({
      jurisdictionCode: "US-DE",
      entityType: "C_CORP",
      functionalCurrency: "EUR",
      locale: "en-US",
      authorizedShares: ["10000000"],
    });
  });

  test("authorized amounts above the Postgres BIGINT max are invalid", () => {
    const us = initialOnboardingJurisdiction(catalog, "US-DE");
    if (!us) throw new Error("fixture");
    expect(
      missingAuthorized(setAuthorizedShares(us, 0, PG_BIGINT_MAX.toString())),
    ).toEqual([]);
    expect(
      missingAuthorized(
        setAuthorizedShares(us, 0, (PG_BIGINT_MAX + 1n).toString()),
      ),
    ).toEqual([0]);
  });

  test("ready only with a chosen jurisdiction, valid currency and amounts", () => {
    const us = initialOnboardingJurisdiction(catalog, "US-DE");
    if (!us) throw new Error("fixture");
    expect(isOnboardingReady(null)).toBe(false);
    expect(isOnboardingReady(us)).toBe(true);
    expect(currencyInvalid({ ...us, functionalCurrency: "US" })).toBe(true);
    expect(isOnboardingReady({ ...us, functionalCurrency: "U$D" })).toBe(false);
    expect(isOnboardingReady(selectEntityType(us, catalog, "LLC"))).toBe(false);
  });
});
