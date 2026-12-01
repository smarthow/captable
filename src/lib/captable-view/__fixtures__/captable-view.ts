/**
 * Fictional cap table fixtures for tests and stories. Every name is made up;
 * no real company or person data.
 */
import type { CapTableView } from "../types";

const USD = (amount: string) => ({ amount, currency: "USD" });

export const fullyDilutedFixture: CapTableView = {
  companyId: "company_fixture",
  asOf: "2026-11-30",
  mode: "fully-diluted",
  currency: "USD",
  locale: "en-US",
  shareClasses: [
    {
      id: "class_common",
      name: "Common",
      classType: "COMMON",
      authorized: "10000000",
      issued: "7000000",
      reserved: "1000000",
      available: "2000000",
      usage: "ok",
    },
    {
      id: "class_seed",
      name: "Series Seed Preferred",
      classType: "PREFERRED",
      authorized: "1600000",
      issued: "1500000",
      reserved: "0",
      available: "100000",
      usage: "near-limit",
    },
  ],
  rows: [
    {
      stakeholderId: "sh_founder_a",
      name: "Ada Placeholder",
      relationship: "FOUNDER",
      sharesByClass: { class_common: "4000000" },
      options: "0",
      warrants: "0",
      total: "4000000",
      ownership: "42.1053",
      invested: USD("40.00"),
    },
    {
      stakeholderId: "sh_founder_b",
      name: "Bo Example",
      relationship: "FOUNDER",
      sharesByClass: { class_common: "3000000" },
      options: "0",
      warrants: "0",
      total: "3000000",
      ownership: "31.5789",
      invested: USD("30.00"),
    },
    {
      stakeholderId: "sh_fund",
      name: "Sample Ventures I, L.P.",
      relationship: "INVESTOR",
      sharesByClass: { class_seed: "1500000" },
      options: "0",
      warrants: "0",
      total: "1500000",
      ownership: "15.7895",
      invested: USD("1500000.00"),
    },
    {
      stakeholderId: "sh_employee",
      name: "Cy Fictional",
      relationship: "EMPLOYEE",
      sharesByClass: {},
      options: "400000",
      warrants: "0",
      total: "400000",
      ownership: "4.2105",
      invested: USD("0"),
    },
  ],
  pools: [
    {
      id: "plan_2026",
      name: "2026 Equity Incentive Plan",
      reserved: "1000000",
      granted: "400000",
      available: "600000",
      ownership: "6.3158",
    },
  ],
  convertiblesAsConverted: null,
  totals: {
    sharesByClass: { class_common: "7000000", class_seed: "1500000" },
    options: "400000",
    warrants: "0",
    poolAvailable: "600000",
    total: "9500000",
    ownership: "100",
    invested: USD("1500070.00"),
  },
  convertibles: {
    includedInFullyDiluted: false,
    rows: [
      {
        id: "safe_1",
        publicId: "SAFE-01",
        instrument: "SAFE_POST_MONEY",
        instrumentLabel: "Post-money SAFE",
        holderName: "Angel Testperson",
        principal: USD("500000.00"),
        accruedInterest: null,
        conversionAmount: USD("500000.00"),
        conversionPrice: USD("0.95"),
        conversionMethod: "Valuation cap",
        targetShareClassName: "Series A Preferred",
        asConvertedShares: "526315",
        ownership: "5.2500",
        assumptions: [
          { key: "valuationCap", label: "Valuation cap", type: "money", value: USD("10000000.00") },
          { key: "discount", label: "Discount", type: "percent", value: "20" },
        ],
      },
      {
        id: "note_1",
        publicId: "CN-01",
        instrument: "CONVERTIBLE_NOTE",
        instrumentLabel: "Convertible note",
        holderName: "Note Holder, \"Test\" Fund",
        principal: USD("250000.00"),
        accruedInterest: USD("12500.00"),
        conversionAmount: USD("262500.00"),
        conversionPrice: USD("1.00"),
        conversionMethod: "Discount",
        targetShareClassName: "Series A Preferred",
        asConvertedShares: "262500",
        ownership: "2.6200",
        assumptions: [
          { key: "interestRate", label: "Interest rate (simple)", type: "percent", value: "5" },
          { key: "maturityDate", label: "Maturity date", type: "date", value: "2027-06-30" },
        ],
      },
    ],
    assumptions: [
      { key: "trigger", label: "Conversion trigger", type: "text", value: "Next priced equity round" },
      { key: "roundPrice", label: "Assumed round price per share", type: "money", value: USD("1.25") },
      { key: "conversionDate", label: "Interest accrued until", type: "date", value: "2026-11-30" },
    ],
    totals: {
      principal: USD("750000.00"),
      asConvertedShares: "788815",
      ownership: "7.8700",
    },
  },
  warnings: [
    {
      code: "AUTHORIZED_NEAR_LIMIT",
      severity: "warning",
      message:
        "Series Seed Preferred has 93.75 % of its authorized shares issued or reserved.",
      shareClassId: "class_seed",
    },
  ],
  isEmpty: false,
};

export const outstandingFixture: CapTableView = {
  ...fullyDilutedFixture,
  mode: "outstanding",
  rows: fullyDilutedFixture.rows
    .filter((row) => row.options === "0")
    .map((row) => ({
      ...row,
      ownership:
        {
          sh_founder_a: "47.0588",
          sh_founder_b: "35.2941",
          sh_fund: "17.6471",
        }[row.stakeholderId] ?? "0",
    })),
  pools: [],
  totals: {
    ...fullyDilutedFixture.totals,
    options: "0",
    warrants: "0",
    poolAvailable: "0",
    total: "8500000",
  },
};

export const emptyFixture: CapTableView = {
  ...fullyDilutedFixture,
  shareClasses: [],
  rows: [],
  pools: [],
  totals: {
    sharesByClass: {},
    options: "0",
    warrants: "0",
    poolAvailable: "0",
    total: "0",
    ownership: "0",
    invested: USD("0"),
  },
  convertibles: {
    includedInFullyDiluted: false,
    rows: [],
    assumptions: [],
    totals: {
      principal: USD("0"),
      asConvertedShares: "0",
      ownership: "0",
    },
  },
  warnings: [],
  isEmpty: true,
};
