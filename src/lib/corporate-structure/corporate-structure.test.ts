import { isMessageKey } from "@/lib/i18n";
import { buildCompanyPresetFor } from "@/lib/jurisdictions";
import { describe, expect, test } from "vitest";
import {
  CORPORATE_STRUCTURE_ERRORS,
  CorporateStructureError,
  GroupStructureError,
  PG_BIGINT_MAX,
  assertNoGroupCycle,
  assertOfferedByPack,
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

  test("rejects bad currencies and locales (client-safe schema)", () => {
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

  test("dedupes modules and never disables the cap table", () => {
    const r = corporateStructureInputSchema.safeParse({
      ...valid(),
      enabledModules: ["captable", "reports", "captable"],
    });
    expect(r.success && r.data.enabledModules).toEqual(["captable", "reports"]);
    expect(
      paths(
        corporateStructureInputSchema.safeParse({
          ...valid(),
          enabledModules: ["reports"],
        }),
      ),
    ).toEqual(["enabledModules"]);
  });

  test("enforces cliff ≤ vesting on the server schema", () => {
    const v = valid();
    const [first] = v.vestingTemplates;
    if (!first) throw new Error("fixture");
    expect(
      paths(
        corporateStructureInputSchema.safeParse({
          ...v,
          vestingTemplates: [{ ...first, cliffMonths: 60 }],
        }),
      ),
    ).toEqual(["vestingTemplates.0.cliffMonths"]);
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

describe("assertOfferedByPack", () => {
  const code = (fn: () => void) => {
    try {
      fn();
      return null;
    } catch (e) {
      return e instanceof CorporateStructureError ? e.code : String(e);
    }
  };

  test("jurisdiction, entity type and templates must be offered", () => {
    expect(code(() => assertOfferedByPack(valid()))).toBeNull();
    expect(
      code(() => assertOfferedByPack({ ...valid(), jurisdictionCode: "XX" })),
    ).toBe("corporateStructure.error.unknownJurisdiction");
    expect(
      code(() => assertOfferedByPack({ ...valid(), entityType: "C_CORP" })),
    ).toBe("corporateStructure.error.entityTypeNotOffered");
    expect(
      code(() =>
        assertOfferedByPack({
          ...valid(),
          instrumentTemplates: buildCompanyPresetFor("US-DE", "C_CORP").settings
            .instrumentTemplates,
        }),
      ),
    ).toBe("corporateStructure.error.templateNotOffered");
  });

  test("every error code has an en/pt-BR message", () => {
    for (const key of Object.keys(CORPORATE_STRUCTURE_ERRORS)) {
      expect(isMessageKey(key), key).toBe(true);
    }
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
    ).toThrow(CorporateStructureError);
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
  const base = {
    jurisdictionCode: "US-DE",
    entityType: "LLC",
    functionalCurrency: "USD",
    locale: "en-US",
    authorizedShares: ["1000000"],
  };

  test("validates shape; pack offering is checked on the server", () => {
    expect(onboardingJurisdictionSchema.safeParse(base).success).toBe(true);
    expect(() => assertOfferedByPack({ ...base, entityType: "SA" })).toThrow(
      CorporateStructureError,
    );
    expect(
      paths(
        onboardingJurisdictionSchema.safeParse({
          ...base,
          authorizedShares: ["1.5"],
        }),
      ),
    ).toEqual(["authorizedShares.0"]);
    // Must be a validation error, not a BigInt SyntaxError.
    expect(
      paths(
        onboardingJurisdictionSchema.safeParse({
          ...base,
          authorizedShares: ["1e3"],
        }),
      ),
    ).toEqual(["authorizedShares.0"]);
  });

  test("authorized amounts fit a Postgres bigint", () => {
    const ok = PG_BIGINT_MAX.toString();
    const tooBig = (PG_BIGINT_MAX + 1n).toString();
    expect(
      onboardingJurisdictionSchema.safeParse({
        ...base,
        authorizedShares: [ok],
      }).success,
    ).toBe(true);
    expect(
      paths(
        onboardingJurisdictionSchema.safeParse({
          ...base,
          authorizedShares: [tooBig],
        }),
      ),
    ).toEqual(["authorizedShares.0"]);
    expect(
      paths(
        onboardingJurisdictionSchema.safeParse({
          ...base,
          authorizedShares: ["0"],
        }),
      ),
    ).toEqual(["authorizedShares.0"]);
  });
});
