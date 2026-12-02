/**
 * Fictional cap table fixtures for tests. Every name is made up; no real
 * company or person data. Ownership values are engine-style fractions that
 * sum to exactly 1 (largest-remainder rounding, 10 decimal places).
 */
import type { CapTableHolderRow, CapTableViewModel } from "../types";

const USD = (amount: string) => ({ amount, currency: "USD" });

const holder = (
  row: Pick<CapTableHolderRow, "stakeholderId" | "name" | "relationship"> &
    Partial<CapTableHolderRow>,
): CapTableHolderRow => ({
  sharesByClass: {},
  options: "0",
  warrants: "0",
  convertibles: "0",
  total: "0",
  ownership: "0",
  invested: USD("0"),
  ...row,
});

export const fullyDilutedFixture: CapTableViewModel = {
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
    holder({
      stakeholderId: "sh_founder_a",
      name: "Ada Placeholder",
      relationship: "FOUNDER",
      sharesByClass: { class_common: "4000000" },
      total: "4000000",
      ownership: "0.3902439024",
      invested: USD("40.00"),
    }),
    holder({
      stakeholderId: "sh_founder_b",
      name: "Bo Example",
      relationship: "FOUNDER",
      sharesByClass: { class_common: "3000000" },
      total: "3000000",
      ownership: "0.2926829268",
      invested: USD("30.00"),
    }),
    holder({
      stakeholderId: "sh_fund",
      name: "Sample Ventures I, L.P.",
      relationship: "INVESTOR",
      sharesByClass: { class_seed: "1500000" },
      total: "1500000",
      ownership: "0.1463414634",
      invested: USD("1500000.00"),
    }),
    holder({
      stakeholderId: "sh_angel",
      name: "Angel Testperson",
      relationship: "INVESTOR",
      convertibles: "500000",
      total: "500000",
      ownership: "0.0487804878",
    }),
    holder({
      stakeholderId: "sh_employee",
      name: "Cy Fictional",
      relationship: "EMPLOYEE",
      options: "400000",
      total: "400000",
      ownership: "0.0390243903",
    }),
    holder({
      stakeholderId: "sh_note",
      name: 'Note Holder, "Test" Fund',
      relationship: "INVESTOR",
      convertibles: "250000",
      total: "250000",
      ownership: "0.0243902439",
    }),
  ],
  pool: { available: "600000", ownership: "0.0585365854" },
  totals: {
    sharesByClass: { class_common: "7000000", class_seed: "1500000" },
    options: "400000",
    warrants: "0",
    convertibles: "750000",
    total: "10250000",
    ownership: "1",
    // All-time: includes 30.00 paid by a holder who has since fully exited.
    invested: USD("1500100.00"),
  },
  convertibles: {
    includedInFullyDiluted: true,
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
        conversionPrice: USD("1.00"),
        conversionMethod: "Valuation cap",
        targetShareClassName: null,
        asConvertedShares: "500000",
        ownership: null,
        assumptions: [
          {
            key: "valuationCap",
            label: "Valuation cap",
            type: "money",
            value: USD("10000000.00"),
          },
          {
            key: "discountRate",
            label: "Discount",
            type: "percent",
            value: "0.2",
          },
        ],
      },
      {
        id: "note_1",
        publicId: "CN-01",
        instrument: "CONVERTIBLE_NOTE",
        instrumentLabel: "Convertible note",
        holderName: 'Note Holder, "Test" Fund',
        principal: USD("250000.00"),
        accruedInterest: null,
        conversionAmount: USD("250000.00"),
        conversionPrice: USD("1.00"),
        conversionMethod: "Discount",
        targetShareClassName: null,
        asConvertedShares: "250000",
        ownership: null,
        assumptions: [
          {
            key: "interestRate",
            label: "Interest rate",
            type: "percent",
            value: "0.05",
          },
          {
            key: "maturityDate",
            label: "Maturity date",
            type: "date",
            value: "2027-06-30",
          },
        ],
      },
    ],
    assumptions: [
      {
        key: "scenario",
        label: "Conversion scenario",
        type: "text",
        value:
          "Priced round at a pre-money valuation equal to the lowest valuation cap; no new money; pool unchanged",
      },
      {
        key: "roundPrice",
        label: "Assumed round price per share",
        type: "money",
        value: USD("1.25"),
      },
      {
        key: "conversionDate",
        label: "Conversion date",
        type: "date",
        value: "2026-11-30",
      },
      {
        key: "accruedInterest",
        label: "Accrued interest",
        type: "text",
        value: "Not included",
      },
    ],
    totals: {
      principal: USD("750000.00"),
      principalByCurrency: { USD: "750000.00" },
      principalInOtherCurrencies: false,
      asConvertedShares: "750000",
    },
  },
  warnings: [
    {
      code: "us-de.authorized_near_limit",
      severity: "warning",
      message:
        "Series Seed Preferred has 93.75% of its authorized shares issued or reserved.",
      shareClassId: "class_seed",
    },
  ],
  isEmpty: false,
};

const OUTSTANDING_OWNERSHIP: Record<string, string> = {
  sh_founder_a: "0.4705882353",
  sh_founder_b: "0.3529411765",
  sh_fund: "0.1764705882",
};

export const outstandingFixture: CapTableViewModel = {
  ...fullyDilutedFixture,
  mode: "outstanding",
  rows: fullyDilutedFixture.rows
    .filter((row) => row.stakeholderId in OUTSTANDING_OWNERSHIP)
    .map((row) => ({
      ...row,
      ownership: OUTSTANDING_OWNERSHIP[row.stakeholderId] ?? "0",
    })),
  pool: null,
  totals: {
    ...fullyDilutedFixture.totals,
    options: "0",
    warrants: "0",
    convertibles: "0",
    total: "8500000",
  },
};

export const emptyFixture: CapTableViewModel = {
  ...fullyDilutedFixture,
  shareClasses: [],
  rows: [],
  pool: null,
  totals: {
    sharesByClass: {},
    options: "0",
    warrants: "0",
    convertibles: "0",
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
      principalByCurrency: { USD: "0" },
      principalInOtherCurrencies: false,
      asConvertedShares: "0",
    },
  },
  warnings: [],
  isEmpty: true,
};
