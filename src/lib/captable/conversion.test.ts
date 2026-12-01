import { Prisma } from "@prisma/client";
import { describe, expect, test } from "vitest";
import {
  accruedInterest,
  conversionAmount,
  convertInstrument,
  resolveMfnTerms,
} from "./conversion";
import { d, date } from "./test-utils";
import type { ConvertibleInstrument } from "./types";

const base: ConvertibleInstrument = {
  id: "i1",
  stakeholderId: "inv",
  method: "POST_MONEY_SAFE",
  principal: d("100000"),
  currency: "USD",
  issueDate: date("2024-01-01"),
};

describe("accruedInterest (ACT/365)", () => {
  const P = d("100000");
  const from = date("2024-01-01");
  const oneYear = date("2024-12-31"); // 365 days (2024 is a leap year)

  test("simple", () => {
    expect(accruedInterest(P, { rate: d("0.08"), method: "SIMPLE" }, from, oneYear).toString()).toBe("8000");
    // 730 days = 2 years
    expect(accruedInterest(P, { rate: d("0.05"), method: "SIMPLE" }, from, date("2025-12-31")).toString()).toBe("10000");
  });

  test("compound annually over 2 years: P((1+r)^2 - 1)", () => {
    expect(
      accruedInterest(P, { rate: d("0.1"), method: "COMPOUND", compounding: "ANNUALLY" }, from, date("2025-12-31")).toString(),
    ).toBe("21000");
  });

  test("compound monthly / semi-annually / daily / continuously over 1 year", () => {
    const at = (compounding: "MONTHLY" | "SEMI_ANNUALLY" | "DAILY" | "CONTINUOUSLY") =>
      accruedInterest(P, { rate: d("0.12"), method: "COMPOUND", compounding }, from, oneYear).toDecimalPlaces(6).toString();
    expect(at("MONTHLY")).toBe("12682.503013"); // 100000 * (1.01^12 - 1)
    expect(at("SEMI_ANNUALLY")).toBe("12360"); // 100000 * (1.06^2 - 1)
    expect(at("DAILY")).toBe("12747.461564");
    expect(at("CONTINUOUSLY")).toBe("12749.685158"); // 100000 * (e^0.12 - 1)
  });

  test("defaults to annual compounding; zero or negative periods accrue nothing", () => {
    expect(accruedInterest(P, { rate: d("0.1"), method: "COMPOUND" }, from, oneYear).toString()).toBe("10000");
    expect(accruedInterest(P, { rate: d("0.1"), method: "SIMPLE" }, oneYear, from).toString()).toBe("0");
    expect(accruedInterest(P, { rate: d("0"), method: "SIMPLE" }, from, oneYear).toString()).toBe("0");
  });

  test("accepts Prisma decimals", () => {
    expect(
      accruedInterest(new Prisma.Decimal("1000") as never, { rate: new Prisma.Decimal("0.1") as never, method: "SIMPLE" }, from, oneYear).toString(),
    ).toBe("100");
  });
});

describe("convertInstrument", () => {
  const ctx = {
    conversionDate: date("2025-01-01"),
    roundPricePerShare: d("2"),
    companyCapitalization: 10_000_000n,
  };

  test("cap wins when cap price is lower", () => {
    // cap price = 10M / 10M = 1.00 < round price 2.00
    const r = convertInstrument({ ...base, valuationCap: d("10000000") }, ctx);
    expect(r).toMatchObject({ priceBasis: "CAP", shares: 100_000n });
    expect(r.conversionPrice.toString()).toBe("1");
  });

  test("discount wins when discount price is lower", () => {
    // cap price = 30M/10M = 3.00; discount price = 2 * 0.8 = 1.60
    const r = convertInstrument({ ...base, valuationCap: d("30000000"), discountRate: d("0.2") }, ctx);
    expect(r.priceBasis).toBe("DISCOUNT");
    expect(r.conversionPrice.toString()).toBe("1.6");
    expect(r.shares).toBe(62_500n);
  });

  test("uncapped, no discount converts at round price; shares round down", () => {
    const r = convertInstrument({ ...base, principal: d("100001") }, ctx);
    expect(r).toMatchObject({ priceBasis: "ROUND_PRICE", shares: 50_000n });
  });

  test("cap and discount tie: cap basis reported", () => {
    const r = convertInstrument({ ...base, valuationCap: d("16000000"), discountRate: d("0.2") }, ctx);
    expect(r.priceBasis).toBe("CAP");
  });

  test("convertible note converts principal plus accrued interest", () => {
    const note: ConvertibleInstrument = {
      ...base,
      method: "CONVERTIBLE_NOTE",
      issueDate: date("2024-01-01"),
      discountRate: d("0.2"),
      interest: { rate: d("0.08"), method: "SIMPLE" },
    };
    const r = convertInstrument(note, { ...ctx, conversionDate: date("2024-12-31") });
    expect(r.conversionAmount.toString()).toBe("108000");
    expect(r.shares).toBe(67_500n); // 108000 / 1.60
    expect(r.assumptions[0]).toMatch(/Interest on i1 accrued simple through 2024-12-31/);
    expect(conversionAmount(note, date("2024-12-31")).toString()).toBe("108000");
  });

  test("non-positive round price is rejected", () => {
    expect(() => convertInstrument(base, { ...ctx, roundPricePerShare: d("0") })).toThrow(RangeError);
  });

  test("zero capitalization ignores the cap", () => {
    expect(convertInstrument({ ...base, valuationCap: d("1") }, { ...ctx, companyCapitalization: 0n }).priceBasis).toBe("ROUND_PRICE");
  });
});

describe("MFN", () => {
  const mfn: ConvertibleInstrument = { ...base, id: "mfn", method: "MFN_SAFE", issueDate: date("2024-01-01") };
  const earlier: ConvertibleInstrument = { ...base, id: "early", valuationCap: d("1000000"), issueDate: date("2023-06-01") };
  const laterCap: ConvertibleInstrument = { ...base, id: "later-cap", valuationCap: d("8000000"), issueDate: date("2024-06-01") };
  const laterBetterCap: ConvertibleInstrument = { ...base, id: "later-cap2", valuationCap: d("6000000"), issueDate: date("2024-07-01") };
  const laterDiscount: ConvertibleInstrument = { ...base, id: "later-disc", discountRate: d("0.15"), issueDate: date("2024-08-01") };
  const otherMfn: ConvertibleInstrument = { ...mfn, id: "mfn2", valuationCap: d("1"), issueDate: date("2024-09-01") };

  test("adopts best later cap and discount, ignores earlier and other MFNs", () => {
    const { instrument, sourceIds } = resolveMfnTerms(mfn, [mfn, earlier, laterCap, laterBetterCap, laterDiscount, otherMfn]);
    expect(instrument.method).toBe("POST_MONEY_SAFE");
    expect(instrument.valuationCap?.toString()).toBe("6000000");
    expect(instrument.discountRate?.toString()).toBe("0.15");
    expect(sourceIds).toEqual(["later-cap", "later-cap2", "later-disc"]);
  });

  test("non-MFN instruments are returned unchanged", () => {
    expect(resolveMfnTerms(laterCap, [laterBetterCap]).instrument).toBe(laterCap);
  });

  test("conversion records MFN assumption; no better terms converts at round price", () => {
    const ctx = { conversionDate: date("2025-01-01"), roundPricePerShare: d("1"), companyCapitalization: 10_000_000n };
    const withPeers = convertInstrument(mfn, { ...ctx, peers: [laterBetterCap] });
    expect(withPeers.priceBasis).toBe("CAP");
    expect(withPeers.conversionPrice.toString()).toBe("0.6");
    expect(withPeers.assumptions[0]).toMatch(/adopts terms from later-cap2/);
    const alone = convertInstrument(mfn, ctx);
    expect(alone.priceBasis).toBe("ROUND_PRICE");
    expect(alone.assumptions[0]).toMatch(/no later instrument/);
  });
});
