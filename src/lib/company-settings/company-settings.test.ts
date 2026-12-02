import { describe, expect, test } from "vitest";
import {
  companySettingsSchema,
  currencyCodeSchema,
  instrumentTemplateSchema,
  isModuleEnabled,
  vestingTemplateSchema,
} from ".";

describe("company settings schemas", () => {
  test("currency must be ISO-4217 upper-case", () => {
    expect(currencyCodeSchema.safeParse("BRL").success).toBe(true);
    expect(currencyCodeSchema.safeParse("brl").success).toBe(false);
    expect(currencyCodeSchema.safeParse("US").success).toBe(false);
  });

  test("vesting template", () => {
    expect(
      vestingTemplateSchema.safeParse({
        id: "v",
        name: "4y",
        vestingMonths: 48,
        cliffMonths: 12,
        frequencyMonths: 1,
      }).success,
    ).toBe(true);
    expect(
      vestingTemplateSchema.safeParse({
        id: "v",
        name: "bad",
        vestingMonths: 48,
        cliffMonths: 12,
        frequencyMonths: 0,
      }).success,
    ).toBe(false);
  });

  test("instrument template defaults use decimal strings", () => {
    const base = {
      code: "CN",
      name: "Note",
      kind: "CONVERTIBLE_NOTE",
      method: "CONVERTIBLE_NOTE",
      enabled: true,
    };
    expect(
      instrumentTemplateSchema.safeParse({
        ...base,
        defaults: { interestRate: "0.08" },
      }).success,
    ).toBe(true);
    expect(
      instrumentTemplateSchema.safeParse({
        ...base,
        defaults: { interestRate: "8%" },
      }).success,
    ).toBe(false);
    expect(
      instrumentTemplateSchema.safeParse({ ...base, method: "MAGIC" }).success,
    ).toBe(false);
  });

  test("full settings and module toggle", () => {
    const parsed = companySettingsSchema.parse({
      jurisdictionCode: "GENERIC",
      entityType: "CORPORATION",
      functionalCurrency: "USD",
      locale: "en-US",
      enabledModules: ["captable", "reports"],
      vestingTemplates: [],
      instrumentTemplates: [],
    });
    expect(isModuleEnabled(parsed.enabledModules, "reports")).toBe(true);
    expect(isModuleEnabled(parsed.enabledModules, "fundraise")).toBe(false);
    expect(
      companySettingsSchema.safeParse({
        ...parsed,
        enabledModules: ["billing"],
      }).success,
    ).toBe(false);
  });
});
