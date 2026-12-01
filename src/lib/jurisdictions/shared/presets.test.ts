import { describe, expect, test } from "vitest";
import { BR_PRESET } from "../br/catalog";
import { US_DE_PRESET } from "../us-de/catalog";
import { UnknownEntityTypeError, buildCompanyPreset } from "./presets";

describe("buildCompanyPreset", () => {
  test("US-DE C-corp: USD, common stock, SAFEs and notes, 48/12 vesting", () => {
    const p = buildCompanyPreset(US_DE_PRESET, "C_CORP");
    expect(p.settings).toMatchObject({
      jurisdictionCode: "US-DE",
      entityType: "C_CORP",
      functionalCurrency: "USD",
      locale: "en-US",
    });
    expect(
      p.shareClasses.map((c) => [c.name, c.parValue, c.authorizedShares]),
    ).toEqual([["Common Stock", "0.00001", "10000000"]]);
    expect(
      p.settings.instrumentTemplates
        .filter((t) => t.enabled)
        .map((t) => t.code),
    ).toEqual(["POST_MONEY_SAFE", "PRE_MONEY_SAFE", "CONVERTIBLE_NOTE"]);
    expect(p.settings.vestingTemplates[0]).toMatchObject({
      vestingMonths: 48,
      cliffMonths: 12,
      frequencyMonths: 1,
    });
    expect(p.supportsOptionPool).toBe(true);
  });

  test("US-DE LLC disables SAFEs and uses units", () => {
    const p = buildCompanyPreset(US_DE_PRESET, "LLC");
    expect(p.equityUnit).toBe("UNIT");
    expect(
      p.settings.instrumentTemplates
        .filter((t) => t.enabled)
        .map((t) => t.code),
    ).toEqual(["CONVERTIBLE_NOTE"]);
  });

  test("BR Ltda: BRL, pt-BR, quotas with nominal value", () => {
    const p = buildCompanyPreset(BR_PRESET, "LTDA");
    expect(p.settings.functionalCurrency).toBe("BRL");
    expect(p.settings.locale).toBe("pt-BR");
    expect(p.equityUnit).toBe("QUOTA");
    expect(p.shareClasses[0]?.parValue).toBe("1.00");
    expect(p.supportsOptionPool).toBe(false);
  });

  test("overrides currency and locale (e.g. BR subsidiary reporting in USD)", () => {
    const p = buildCompanyPreset(BR_PRESET, "SA", {
      functionalCurrency: "usd",
      locale: "en-US",
    });
    expect(p.settings.functionalCurrency).toBe("USD");
    expect(p.settings.locale).toBe("en-US");
  });

  test("returns fresh copies", () => {
    const a = buildCompanyPreset(BR_PRESET, "LTDA");
    const first = a.shareClasses[0];
    if (first) first.name = "changed";
    expect(buildCompanyPreset(BR_PRESET, "LTDA").shareClasses[0]?.name).toBe(
      "Quotas",
    );
  });

  test("rejects unknown entity types", () => {
    expect(() => buildCompanyPreset(BR_PRESET, "C_CORP")).toThrow(
      UnknownEntityTypeError,
    );
  });
});
