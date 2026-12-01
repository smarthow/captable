import { buildCompanyPresetFor } from "@/lib/jurisdictions";
import { describe, expect, test } from "vitest";
import {
  GroupStructureError,
  assertNoGroupCycle,
  changedFields,
  corporateStructureInputSchema,
  fractionToPercent,
  onboardingJurisdictionSchema,
  percentToFraction,
  shareClassSeeds,
} from ".";

const valid = () => {
  const preset = buildCompanyPresetFor("BR", "LTDA");
  return {
    ...preset.settings,
    locale: "pt-BR" as const,
    enabledModules: ["captable", "reports"] as ("captable" | "reports")[],
    parentCompanyId: null,
    parentOwnershipPercent: null,
  };
};

const paths = (r: {
  success: boolean;
  error?: { issues: { path: (string | number)[] }[] };
}) => (r.success ? [] : (r.error?.issues ?? []).map((i) => i.path.join(".")));

describe("corporateStructureInputSchema", () => {
  test("accepts a BR Ltda preset", () => {
    expect(corporateStructureInputSchema.safeParse(valid()).success).toBe(true);
  });

  test("rejects entity types and templates the pack does not offer", () => {
    const r = corporateStructureInputSchema.safeParse({
      ...valid(),
      entityType: "C_CORP",
      instrumentTemplates: buildCompanyPresetFor("US-DE", "C_CORP").settings
        .instrumentTemplates,
    });
    expect(paths(r)).toEqual([
      "entityType",
      "instrumentTemplates.0.code",
      "instrumentTemplates.1.code",
      "instrumentTemplates.2.code",
    ]);
  });

  test("rejects unknown jurisdictions, currencies and locales", () => {
    expect(
      paths(
        corporateStructureInputSchema.safeParse({
          ...valid(),
          jurisdictionCode: "XX",
        }),
      ),
    ).toEqual(["jurisdictionCode"]);
    expect(
      paths(
        corporateStructureInputSchema.safeParse({
          ...valid(),
          functionalCurrency: "brl",
          locale: "fr-FR",
        }),
      ).sort(),
    ).toEqual(["functionalCurrency", "locale"]);
  });

  test("ownership needs a parent and must be ≤ 100%", () => {
    expect(
      paths(
        corporateStructureInputSchema.safeParse({
          ...valid(),
          parentOwnershipPercent: "60",
        }),
      ),
    ).toEqual(["parentOwnershipPercent"]);
    expect(
      paths(
        corporateStructureInputSchema.safeParse({
          ...valid(),
          parentCompanyId: "co_parent",
          parentOwnershipPercent: "100.5",
        }),
      ),
    ).toEqual(["parentOwnershipPercent"]);
    expect(
      corporateStructureInputSchema.safeParse({
        ...valid(),
        parentCompanyId: "co_parent",
        parentOwnershipPercent: "62.5",
      }).success,
    ).toBe(true);
  });
});

describe("ownership percent ↔ fraction", () => {
  test("round-trips without floating point", () => {
    expect(percentToFraction("62.5")?.toString()).toBe("0.625");
    expect(fractionToPercent(percentToFraction("33.333333"))).toBe("33.333333");
    expect(percentToFraction(null)).toBeNull();
    expect(fractionToPercent(null)).toBeNull();
  });
});

describe("assertNoGroupCycle", () => {
  const parents = new Map<string, string | null>([
    ["holding", null],
    ["sub", "holding"],
    ["subsub", "sub"],
  ]);

  test("allows a parent from another branch", () => {
    expect(() => assertNoGroupCycle("new", "subsub", parents)).not.toThrow();
    expect(() => assertNoGroupCycle("sub", null, parents)).not.toThrow();
  });

  test("rejects self and descendants as parent", () => {
    expect(() => assertNoGroupCycle("holding", "holding", parents)).toThrow(
      GroupStructureError,
    );
    expect(() => assertNoGroupCycle("holding", "subsub", parents)).toThrow(
      GroupStructureError,
    );
  });
});

describe("changedFields", () => {
  test("lists changed top-level fields, comparing nested values", () => {
    const a = valid();
    expect(
      changedFields(a, {
        ...a,
        locale: "en-US",
        vestingTemplates: [...a.vestingTemplates],
        enabledModules: ["captable"],
      }),
    ).toEqual(["locale", "enabledModules"]);
  });
});

describe("shareClassSeeds", () => {
  const approvalDate = new Date("2026-01-15T00:00:00Z");

  test("C-corp uses the preset authorized shares and par value", () => {
    const [common] = shareClassSeeds(buildCompanyPresetFor("US-DE", "C_CORP"), {
      authorizedShares: [],
      approvalDate,
    });
    expect(common).toMatchObject({
      idx: 1,
      name: "Common Stock",
      classType: "COMMON",
      prefix: "CS",
      certificatePrefix: "CS",
      initialSharesAuthorized: 10_000_000n,
      currency: "USD",
    });
    expect(common?.parValue.toString()).toBe("0.00001");
  });

  test("Ltda requires the number of quotas", () => {
    const preset = buildCompanyPresetFor("BR", "LTDA");
    expect(() =>
      shareClassSeeds(preset, { authorizedShares: [], approvalDate }),
    ).toThrow(/quotas/);
    const [quotas] = shareClassSeeds(preset, {
      authorizedShares: ["100000"],
      approvalDate,
    });
    expect(quotas?.initialSharesAuthorized).toBe(100_000n);
    expect(quotas?.certificatePrefix).toBe("QT");
    expect(quotas?.currency).toBe("BRL");
  });
});

describe("onboardingJurisdictionSchema", () => {
  test("validates against the pack", () => {
    const base = {
      jurisdictionCode: "US-DE",
      entityType: "LLC",
      functionalCurrency: "USD",
      locale: "en-US",
      authorizedShares: ["1000000"],
    };
    expect(onboardingJurisdictionSchema.safeParse(base).success).toBe(true);
    expect(
      paths(
        onboardingJurisdictionSchema.safeParse({ ...base, entityType: "SA" }),
      ),
    ).toEqual(["entityType"]);
    expect(
      paths(
        onboardingJurisdictionSchema.safeParse({
          ...base,
          authorizedShares: ["1.5"],
        }),
      ),
    ).toEqual(["authorizedShares.0"]);
  });
});
