import { describe, expect, it } from "vitest";
import { percentToFraction } from "./format";
import { buildIssuancePlan } from "./issuance-plan";
import { FxError, convertToFunctional, currencyMinorUnits } from "./money";
import { ZodModelRoundSchema, ZodRecordRoundSchema } from "./schema";

describe("currencyMinorUnits", () => {
  it("uses ISO-4217 minor units", () => {
    expect(currencyMinorUnits("USD")).toBe(2);
    expect(currencyMinorUnits("BRL")).toBe(2);
    expect(currencyMinorUnits("JPY")).toBe(0);
  });
});

describe("convertToFunctional", () => {
  it("keeps the amount and forces rate 1 for same currency", () => {
    const r = convertToFunctional({
      originalAmount: "1000000.005",
      originalCurrency: "usd",
      functionalCurrency: "USD",
      fxRate: "5",
    });
    expect(r.amount.toFixed()).toBe("1000000.01");
    expect(r.fxRate.toFixed()).toBe("1");
    expect(r.currency).toBe("USD");
  });

  it("converts foreign amounts using the rate of the date", () => {
    const fxDate = new Date("2026-11-12");
    const r = convertToFunctional({
      originalAmount: "500000",
      originalCurrency: "BRL",
      functionalCurrency: "USD",
      fxRate: "0.1873",
      fxDate,
    });
    expect(r.originalAmount.toFixed()).toBe("500000");
    expect(r.originalCurrency).toBe("BRL");
    expect(r.amount.toFixed()).toBe("93650");
    expect(r.fxDate).toBe(fxDate);
  });

  it("does not lose precision with float-unfriendly values", () => {
    const r = convertToFunctional({
      originalAmount: "0.1",
      originalCurrency: "EUR",
      functionalCurrency: "USD",
      fxRate: "3",
      fxDate: new Date(),
    });
    expect(r.amount.toFixed()).toBe("0.3");
  });

  it("requires rate and date when currencies differ", () => {
    expect(() =>
      convertToFunctional({
        originalAmount: "1",
        originalCurrency: "EUR",
        functionalCurrency: "USD",
      }),
    ).toThrowError(FxError);
    expect(() =>
      convertToFunctional({
        originalAmount: "1",
        originalCurrency: "EUR",
        functionalCurrency: "USD",
        fxRate: "1.1",
      }),
    ).toThrow(/date/);
  });

  it("rejects bad input", () => {
    expect(() =>
      convertToFunctional({
        originalAmount: "0",
        originalCurrency: "USD",
        functionalCurrency: "USD",
      }),
    ).toThrow(/greater than 0/);
    expect(() =>
      convertToFunctional({
        originalAmount: "1e5",
        originalCurrency: "USD",
        functionalCurrency: "USD",
      }),
    ).toThrow(/Invalid decimal/);
    expect(() =>
      convertToFunctional({
        originalAmount: "1",
        originalCurrency: "US",
        functionalCurrency: "USD",
      }),
    ).toThrow(/currency/);
  });
});

describe("buildIssuancePlan", () => {
  it("floors shares and reports residual cash", () => {
    const plan = buildIssuancePlan(
      {
        pricePerShare: "1.2345",
        investors: [
          {
            stakeholderId: "a",
            originalAmount: "1000000",
            originalCurrency: "USD",
          },
          {
            stakeholderId: "b",
            originalAmount: "250000",
            originalCurrency: "BRL",
            fxRate: "0.2",
            fxDate: new Date("2026-11-01"),
          },
        ],
      },
      "USD",
    );

    const [a, b] = plan.issuances;
    // 1_000_000 / 1.2345 = 810044.55... -> 810044
    expect(a?.shares).toBe(810044n);
    expect(a?.sharesValue.toFixed()).toBe("999999.32");
    expect(a?.residual.toFixed()).toBe("0.68");
    // 250_000 BRL * 0.2 = 50_000 USD / 1.2345 = 40502.22 -> 40502
    expect(b?.money.amount.toFixed()).toBe("50000");
    expect(b?.shares).toBe(40502n);
    expect(plan.totalShares).toBe(850546n);
    expect(plan.totalAmount.toFixed()).toBe("1050000");
  });

  it("respects a manual share override", () => {
    const plan = buildIssuancePlan(
      {
        pricePerShare: "2",
        investors: [
          {
            stakeholderId: "a",
            originalAmount: "100",
            originalCurrency: "USD",
            shares: "60",
          },
        ],
      },
      "USD",
    );
    expect(plan.issuances[0]?.shares).toBe(60n);
    expect(plan.issuances[0]?.sharesOverridden).toBe(true);
    expect(plan.issuances[0]?.residual.toFixed()).toBe("-20");
  });

  it("handles share counts beyond Number.MAX_SAFE_INTEGER", () => {
    const plan = buildIssuancePlan(
      {
        pricePerShare: "0.00001",
        investors: [
          {
            stakeholderId: "a",
            originalAmount: "900000000000",
            originalCurrency: "USD",
          },
        ],
      },
      "USD",
    );
    expect(plan.totalShares).toBe(90000000000000000n);
  });
});

describe("schemas", () => {
  const base = {
    name: "Seed",
    roundType: "SEED",
    shareClassId: "sc1",
    closingDate: "2026-12-01",
    pricePerShare: "1.50",
  };

  it("accepts a valid round", () => {
    const r = ZodRecordRoundSchema.safeParse({
      ...base,
      investors: [
        { stakeholderId: "a", originalAmount: "100", originalCurrency: "usd" },
      ],
    });
    expect(r.success).toBe(true);
    if (r.success) expect(r.data.investors[0]?.originalCurrency).toBe("USD");
  });

  it("rejects floats in exponent form, duplicates and unpaired fx", () => {
    const r = ZodRecordRoundSchema.safeParse({
      ...base,
      investors: [
        { stakeholderId: "a", originalAmount: "1e3", originalCurrency: "USD" },
        {
          stakeholderId: "a",
          originalAmount: "10",
          originalCurrency: "EUR",
          fxRate: "1.1",
        },
      ],
    });
    expect(r.success).toBe(false);
    if (!r.success) {
      const paths = r.error.issues.map((i) => i.path.join("."));
      expect(paths).toContain("investors.0.originalAmount");
      expect(paths).toContain("investors.1.stakeholderId");
      expect(paths).toContain("investors.1.fxDate");
    }
  });

  it("validates pool fraction is below 100%", () => {
    expect(
      ZodModelRoundSchema.safeParse({
        preMoneyValuation: "8000000",
        newMoney: "2000000",
        targetPostPoolPct: "1",
      }).success,
    ).toBe(false);
    const ok = ZodModelRoundSchema.parse({
      preMoneyValuation: "8000000",
      newMoney: "2000000",
    });
    expect(ok.targetPostPoolPct).toBe("0");
    expect(ok.convertOutstanding).toBe(true);
  });
});

describe("percentToFraction", () => {
  it.each([
    ["10", "0.1"],
    ["12.5", "0.125"],
    ["0", "0"],
    ["0.05", "0.0005"],
    ["100", "1"],
    ["7", "0.07"],
    ["150.25", "1.5025"],
  ])("%s%% -> %s", (input, expected) => {
    expect(percentToFraction(input)).toBe(expected);
  });

  it("rejects garbage", () => {
    expect(() => percentToFraction("1e2")).toThrow();
    expect(() => percentToFraction("-5")).toThrow();
  });
});
