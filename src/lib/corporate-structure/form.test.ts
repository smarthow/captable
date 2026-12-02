import { describe, expect, test } from "vitest";
import {
  type CatalogJurisdiction,
  type CorporateStructureFormState,
  addVestingTemplate,
  changeEntityType,
  changeJurisdiction,
  formIssues,
  hasFormIssues,
  parseMonths,
  removeVestingTemplate,
  setVestingMonths,
  toFormState,
  toUpdateInput,
  toggleInstrument,
  toggleModule,
  updateVestingTemplate,
  vestingTemplateIssues,
} from "./form";

const catalog: CatalogJurisdiction[] = [
  {
    code: "US-DE",
    label: "United States – Delaware",
    functionalCurrency: "USD",
    locale: "en-US",
    entityTypes: [
      { code: "C_CORP", label: "C corporation", equityUnit: "SHARE" },
      { code: "LLC", label: "LLC", equityUnit: "UNIT" },
    ],
    instrumentTemplates: [
      {
        code: "POST_MONEY_SAFE",
        name: "Post-money SAFE",
        kind: "SAFE",
        method: "POST_MONEY_SAFE",
        enabled: true,
      },
      {
        code: "CONVERTIBLE_NOTE",
        name: "Convertible note",
        kind: "CONVERTIBLE_NOTE",
        method: "CONVERTIBLE_NOTE",
        enabled: true,
      },
    ],
  },
  {
    code: "BR",
    label: "Brasil",
    functionalCurrency: "BRL",
    locale: "pt-BR",
    entityTypes: [
      { code: "LTDA", label: "Ltda", equityUnit: "QUOTA" },
      { code: "SA", label: "S.A.", equityUnit: "SHARE" },
    ],
    instrumentTemplates: [
      {
        code: "BR_MUTUO_CONVERSIVEL",
        name: "Mútuo conversível",
        kind: "CONVERTIBLE_NOTE",
        method: "CONVERTIBLE_NOTE",
        enabled: true,
      },
      {
        code: "CONVERTIBLE_NOTE",
        name: "Convertible note",
        kind: "CONVERTIBLE_NOTE",
        method: "CONVERTIBLE_NOTE",
        enabled: true,
      },
    ],
  },
];

const base = (): CorporateStructureFormState =>
  toFormState({
    settings: {
      jurisdictionCode: "US-DE",
      entityType: "C_CORP",
      functionalCurrency: "USD",
      locale: "en-US",
      enabledModules: ["captable", "reports"],
      vestingTemplates: [
        {
          id: "standard-48-12",
          name: "4 years, 1-year cliff",
          vestingMonths: 48,
          cliffMonths: 12,
          frequencyMonths: 1,
          acceleration: "NONE",
        },
      ],
      instrumentTemplates: catalog[0]?.instrumentTemplates.map((t) => ({
        ...t,
        enabled: t.code === "CONVERTIBLE_NOTE" ? false : t.enabled,
      })) as CorporateStructureFormState["instrumentTemplates"],
    },
    group: { parentCompanyId: null, parentOwnershipPercent: null },
  });

describe("corporate structure form helpers", () => {
  test("round-trips to the update payload", () => {
    const s = { ...base(), functionalCurrency: " usd " };
    expect(toUpdateInput(s)).toMatchObject({
      functionalCurrency: "USD",
      parentCompanyId: null,
      parentOwnershipPercent: null,
    });
  });

  test("sends a supported locale", () => {
    expect(toUpdateInput({ ...base(), locale: "pt-BR" }).locale).toBe("pt-BR");
    expect(toUpdateInput({ ...base(), locale: "pt" }).locale).toBe("pt-BR");
    expect(toUpdateInput({ ...base(), locale: "fr-FR" }).locale).toBe("en-US");
  });

  test("ownership is only sent with a parent", () => {
    const s = { ...base(), parentOwnershipPercent: "60" };
    expect(toUpdateInput(s).parentOwnershipPercent).toBeNull();
    expect(
      toUpdateInput({ ...s, parentCompanyId: "co_parent" })
        .parentOwnershipPercent,
    ).toBe("60");
  });

  test("changing jurisdiction offers the new pack and keeps shared toggles", () => {
    const s = changeJurisdiction(base(), catalog, "BR");
    expect(s.jurisdictionCode).toBe("BR");
    expect(s.entityType).toBe("LTDA");
    expect(s.functionalCurrency).toBe("USD"); // user choice kept
    expect(s.instrumentTemplates.map((t) => [t.code, t.enabled])).toEqual([
      ["BR_MUTUO_CONVERSIVEL", true],
      ["CONVERTIBLE_NOTE", false],
    ]);
    expect(changeJurisdiction(base(), catalog, "XX")).toEqual(base());
  });

  test("toggles modules and instruments immutably", () => {
    const s0 = base();
    const s1 = toggleModule(s0, "fundraise", true);
    expect(s1.enabledModules).toEqual(["captable", "reports", "fundraise"]);
    expect(toggleModule(s1, "captable", false).enabledModules).toEqual([
      "reports",
      "fundraise",
    ]);
    expect(s0.enabledModules).toEqual(["captable", "reports"]);
    const s2 = toggleInstrument(s0, "CONVERTIBLE_NOTE", true);
    expect(s2.instrumentTemplates.every((t) => t.enabled)).toBe(true);
  });

  test("vesting templates: add with market default, edit, keep one", () => {
    const s1 = addVestingTemplate(base(), "Advisors");
    const added = s1.vestingTemplates[1];
    expect(added).toMatchObject({
      id: "custom-2",
      name: "Advisors",
      vestingMonths: 48,
      cliffMonths: 12,
      frequencyMonths: 1,
    });
    const s2 = updateVestingTemplate(s1, "custom-2", { vestingMonths: 24 });
    expect(s2.vestingTemplates[1]?.vestingMonths).toBe(24);
    const s3 = removeVestingTemplate(s2, "custom-2");
    expect(s3.vestingTemplates).toHaveLength(1);
    expect(removeVestingTemplate(s3, "standard-48-12")).toBe(s3);
    expect(addVestingTemplate(s1, "x").vestingTemplates[2]?.id).toBe(
      "custom-3",
    );
  });

  test("flags invalid vesting templates", () => {
    const t = base().vestingTemplates[0];
    if (!t) throw new Error("fixture");
    expect(vestingTemplateIssues(t)).toEqual([]);
    expect(
      vestingTemplateIssues({
        ...t,
        name: " ",
        frequencyMonths: 0,
        cliffMonths: 60,
      }),
    ).toEqual([
      "corporateStructure.vesting.nameRequired",
      "corporateStructure.vesting.frequencyMin",
      "corporateStructure.vesting.cliffExceedsTotal",
    ]);
    expect(hasFormIssues(base())).toBe(false);
    expect(
      hasFormIssues(
        updateVestingTemplate(base(), "standard-48-12", { name: "" }),
      ),
    ).toBe(true);
  });

  test("sets month fields from input text", () => {
    const s = setVestingMonths(base(), "standard-48-12", "cliffMonths", "6");
    expect(s.vestingTemplates[0]?.cliffMonths).toBe(6);
    expect(
      setVestingMonths(s, "standard-48-12", "vestingMonths", "abc")
        .vestingTemplates[0]?.vestingMonths,
    ).toBe(0);
  });

  test("parses month inputs", () => {
    expect(parseMonths("48")).toBe(48);
    expect(parseMonths("")).toBe(0);
    expect(parseMonths("-3")).toBe(0);
  });

  test("entity type changes apply that entity's default templates", () => {
    const withDefaults: CatalogJurisdiction[] = catalog.map((j) =>
      j.code === "US-DE"
        ? {
            ...j,
            entityTypes: [
              {
                code: "C_CORP",
                label: "C corporation",
                equityUnit: "SHARE",
                enabledInstrumentTemplates: [
                  "POST_MONEY_SAFE",
                  "CONVERTIBLE_NOTE",
                ],
              },
              {
                code: "LLC",
                label: "LLC",
                equityUnit: "UNIT",
                enabledInstrumentTemplates: ["CONVERTIBLE_NOTE"],
              },
            ],
          }
        : j,
    );
    const llc = changeEntityType(base(), withDefaults, "LLC");
    expect(llc.entityType).toBe("LLC");
    expect(
      llc.instrumentTemplates.filter((t) => t.enabled).map((t) => t.code),
    ).toEqual(["CONVERTIBLE_NOTE"]);
    // Switching jurisdiction applies the first entity type's defaults.
    const back = changeJurisdiction(llc, withDefaults, "US-DE");
    expect(
      back.instrumentTemplates.filter((t) => t.enabled).map((t) => t.code),
    ).toEqual(["POST_MONEY_SAFE", "CONVERTIBLE_NOTE"]);
    expect(changeEntityType(base(), withDefaults, "LTDA")).toEqual(base());
  });

  test("flags invalid currency and ownership percentage", () => {
    expect(formIssues(base())).toEqual({ currency: null, ownership: null });
    expect(formIssues({ ...base(), functionalCurrency: "US" }).currency).toBe(
      "corporateStructure.currency.invalid",
    );
    const withParent = { ...base(), parentCompanyId: "p1" };
    expect(
      formIssues({ ...withParent, parentOwnershipPercent: "100.5" }).ownership,
    ).toBe("corporateStructure.group.ownershipInvalid");
    expect(
      formIssues({ ...withParent, parentOwnershipPercent: "abc" }).ownership,
    ).toBe("corporateStructure.group.ownershipInvalid");
    expect(
      formIssues({ ...withParent, parentOwnershipPercent: "62.5" }).ownership,
    ).toBeNull();
    expect(hasFormIssues({ ...base(), functionalCurrency: "" })).toBe(true);
  });
});
