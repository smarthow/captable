import { Prisma } from "@prisma/client";
import { describe, expect, test } from "vitest";
import {
  conversionAmount,
  convertInstrument,
  resolveMfnTerms,
} from "./conversion";
import { d, date } from "./test-utils";
import { type ConvertibleInstrument, conversionMethodFor } from "./types";

const base: ConvertibleInstrument = {
  id: "i1",
  stakeholderId: "inv",
  kind: "SAFE_POST_MONEY",
  principal: d("100000"),
  currency: "USD",
  issueDate: date("2024-01-01"),
};

const ctx = {
  conversionDate: date("2025-01-01"),
  roundPricePerShare: d("2"),
  companyCapitalization: 10_000_000n,
};

describe("conversionMethodFor", () => {
  test("maps every instrument kind", () => {
    expect(conversionMethodFor("SAFE_POST_MONEY")).toBe("POST_MONEY_SAFE");
    expect(conversionMethodFor("SAFE_PRE_MONEY")).toBe("PRE_MONEY_SAFE");
    expect(conversionMethodFor("SAFE_MFN")).toBe("MFN_SAFE");
    for (const k of ["CONVERTIBLE_NOTE", "KISS", "BR_MUTUO", "BR_INVESTIMENTO_ANJO"] as const) {
      expect(conversionMethodFor(k)).toBe("CONVERTIBLE_NOTE");
    }
  });
});

describe("conversionAmount", () => {
  test("principal plus accrued interest", () => {
    expect(conversionAmount({ ...base, accruedInterest: d("8000") }).toString()).toBe("108000");
    expect(conversionAmount(base).toString()).toBe("100000");
  });

  test("negative interest is rejected", () => {
    expect(() => conversionAmount({ ...base, accruedInterest: d("-1") })).toThrow(RangeError);
  });
});

describe("convertInstrument", () => {
  test("cap wins when cap price is lower", () => {
    // cap price = 10M / 10M = 1.00 < round price 2.00
    const r = convertInstrument({ ...base, valuationCap: d("10000000") }, ctx);
    expect(r).toMatchObject({ priceBasis: "CAP", shares: 100_000n });
    expect(r.conversionPrice.toString()).toBe("1");
  });

  test("discount wins when discount price is lower", () => {
    // cap price = 30M/10M = 3.00; discount price = 2 × 0.8 = 1.60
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

  test("note converts principal plus accrued interest", () => {
    const r = convertInstrument(
      { ...base, kind: "CONVERTIBLE_NOTE", discountRate: d("0.2"), accruedInterest: d("8000") },
      { ...ctx, conversionDate: date("2024-12-31") },
    );
    expect(r.conversionAmount.toString()).toBe("108000");
    expect(r.shares).toBe(67_500n); // 108000 / 1.60
    expect(r.assumptions[0]).toBe("i1 converts principal plus 8000 accrued interest as of 2024-12-31.");
  });

  test("accepts Prisma decimals (different decimal.js copy)", () => {
    const r = convertInstrument(
      { ...base, principal: new Prisma.Decimal("100000") as never, valuationCap: new Prisma.Decimal("10000000") as never },
      { ...ctx, roundPricePerShare: new Prisma.Decimal("2") as never },
    );
    expect(r.shares).toBe(100_000n);
  });

  test("non-positive round price is rejected", () => {
    expect(() => convertInstrument(base, { ...ctx, roundPricePerShare: d("0") })).toThrow(RangeError);
  });

  test("zero capitalization ignores the cap", () => {
    expect(convertInstrument({ ...base, valuationCap: d("1") }, { ...ctx, companyCapitalization: 0n }).priceBasis).toBe("ROUND_PRICE");
  });
});

describe("MFN", () => {
  const mfn: ConvertibleInstrument = { ...base, id: "mfn", kind: "SAFE_MFN", issueDate: date("2024-01-01") };
  const earlier: ConvertibleInstrument = { ...base, id: "early", valuationCap: d("1000000"), issueDate: date("2023-06-01") };
  const laterCap: ConvertibleInstrument = { ...base, id: "later-cap", valuationCap: d("8000000"), issueDate: date("2024-06-01") };
  const laterBetterCap: ConvertibleInstrument = { ...base, id: "later-cap2", valuationCap: d("6000000"), issueDate: date("2024-07-01") };
  const laterDiscount: ConvertibleInstrument = { ...base, id: "later-disc", discountRate: d("0.15"), issueDate: date("2024-08-01") };
  const otherMfn: ConvertibleInstrument = { ...mfn, id: "mfn2", valuationCap: d("1"), issueDate: date("2024-09-01") };

  test("adopts best later cap and discount, ignores earlier and other MFNs", () => {
    const { instrument, sourceIds } = resolveMfnTerms(mfn, [mfn, earlier, laterCap, laterBetterCap, laterDiscount, otherMfn]);
    expect(instrument.kind).toBe("SAFE_POST_MONEY");
    expect(instrument.valuationCap?.toString()).toBe("6000000");
    expect(instrument.discountRate?.toString()).toBe("0.15");
    expect(sourceIds).toEqual(["later-cap", "later-cap2", "later-disc"]);
  });

  test("non-MFN instruments are returned unchanged", () => {
    expect(resolveMfnTerms(laterCap, [laterBetterCap]).instrument).toBe(laterCap);
  });

  test("conversion records MFN assumption; no better terms converts at round price", () => {
    const c = { ...ctx, roundPricePerShare: d("1") };
    const withPeers = convertInstrument(mfn, { ...c, peers: [laterBetterCap] });
    expect(withPeers.priceBasis).toBe("CAP");
    expect(withPeers.conversionPrice.toString()).toBe("0.6");
    expect(withPeers.assumptions[0]).toMatch(/adopts terms from later-cap2/);
    const alone = convertInstrument(mfn, c);
    expect(alone.priceBasis).toBe("ROUND_PRICE");
    expect(alone.assumptions[0]).toMatch(/no later instrument/);
  });
});
