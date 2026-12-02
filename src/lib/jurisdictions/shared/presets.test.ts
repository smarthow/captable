import { describe, expect, test } from "vitest";
import { companySettingsSchema } from "../../company-settings";
import { BR_PRESET } from "../br/catalog";
import { US_DE_PRESET } from "../us-de/catalog";
import {
  InvalidCurrencyError,
  UnknownEntityTypeError,
  buildCompanyPreset,
} from "./presets";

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

  test("returns deep copies; editing a preset never mutates the defaults", () => {
    const a = buildCompanyPreset(BR_PRESET, "LTDA");
    const fresh = () => buildCompanyPreset(BR_PRESET, "LTDA");
    const before = fresh();

    const cls = a.shareClasses[0];
    if (cls) cls.name = "changed";
    const vesting = a.settings.vestingTemplates[0];
    if (vesting) {
      vesting.name = "changed";
      vesting.cliffMonths = 0;
    }
    const tpl = a.settings.instrumentTemplates[0];
    if (tpl) {
      tpl.name = "changed";
      if (tpl.defaults) tpl.defaults.termMonths = 1;
    }
    a.settings.enabledModules.pop();

    expect(fresh()).toEqual(before);
    expect(BR_PRESET.instrumentTemplates[0]?.defaults?.termMonths).toBe(24);
  });

  test("validates the currency override and normalizes the locale", () => {
    expect(() =>
      buildCompanyPreset(US_DE_PRESET, "C_CORP", { functionalCurrency: "US$" }),
    ).toThrow(InvalidCurrencyError);
    expect(
      buildCompanyPreset(US_DE_PRESET, "C_CORP", {
        functionalCurrency: " eur ",
      }).settings.functionalCurrency,
    ).toBe("EUR");
    expect(
      buildCompanyPreset(US_DE_PRESET, "C_CORP", { locale: "pt" }).settings
        .locale,
    ).toBe("pt-BR");
    expect(
      buildCompanyPreset(US_DE_PRESET, "C_CORP", { locale: "fr-FR" }).settings
        .locale,
    ).toBe("en-US");
  });

  test("every preset produces valid company settings", () => {
    for (const preset of [US_DE_PRESET, BR_PRESET]) {
      for (const entity of preset.entityTypes) {
        const settings = buildCompanyPreset(preset, entity.code).settings;
        const parsed = companySettingsSchema.safeParse(settings);
        expect(
          parsed.error?.issues ?? [],
          `${preset.code}/${entity.code}`,
        ).toEqual([]);
      }
    }
  });

  test("BR vesting templates are named in Portuguese", () => {
    const names = buildCompanyPreset(
      BR_PRESET,
      "LTDA",
    ).settings.vestingTemplates.map((v) => v.name);
    expect(names[0]).toBe("4 anos, cliff de 1 ano, mensal");
    expect(
      buildCompanyPreset(US_DE_PRESET, "C_CORP").settings.vestingTemplates[0]
        ?.name,
    ).toBe("4 years, 1-year cliff, monthly");
  });

  test("rejects unknown entity types", () => {
    expect(() => buildCompanyPreset(BR_PRESET, "C_CORP")).toThrow(
      UnknownEntityTypeError,
    );
  });
});
