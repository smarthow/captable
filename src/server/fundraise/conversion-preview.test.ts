import { describe, expect, it } from "vitest";
import {
  type NoteRowForConversion,
  type SafeRowForConversion,
  noteToInstrument,
  previewConversion,
  safeToInstrument,
} from "./conversion-preview";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);

const note: NoteRowForConversion = {
  id: "cn_1",
  stakeholderId: "sh_1",
  instrumentTemplateKey: "mutuo",
  capital: "100000",
  currency: "BRL",
  conversionCap: "4000000",
  discountRate: "0.2",
  interestRate: "0.08",
  interestMethod: "SIMPLE",
  interestAccrual: null,
  issueDate: d("2025-01-01"),
  maturityDate: d("2027-01-01"),
  settledAt: null,
};

const safe: SafeRowForConversion = {
  id: "safe_1",
  stakeholderId: "sh_2",
  type: "POST_MONEY",
  instrumentTemplateKey: null,
  capital: "500000",
  currency: "USD",
  valuationCap: "10000000",
  discountRate: null,
  issueDate: d("2025-01-01"),
};

describe("noteToInstrument", () => {
  it("adds interest accrued up to the conversion date", () => {
    const i = noteToInstrument(
      note,
      [{ key: "mutuo", kind: "BR_MUTUO" }],
      d("2026-01-01"),
    );
    expect(i.kind).toBe("BR_MUTUO");
    expect(i.accruedInterest?.toFixed(2)).toBe("8000.00");
    expect(i.valuationCap?.toString()).toBe("4000000");
    expect(i.discountRate?.toString()).toBe("0.2");
  });

  it("falls back to CONVERTIBLE_NOTE when the template is unknown", () => {
    expect(noteToInstrument(note, [], d("2026-01-01")).kind).toBe(
      "CONVERTIBLE_NOTE",
    );
  });

  it("stops interest at settlement", () => {
    const i = noteToInstrument(
      { ...note, settledAt: d("2025-07-02") },
      [],
      d("2026-01-01"),
    );
    expect(i.accruedInterest?.toFixed(2)).toBe("4000.00");
  });
});

describe("safeToInstrument", () => {
  it("maps SAFE type to kind when no template is set", () => {
    expect(safeToInstrument(safe, []).kind).toBe("SAFE_POST_MONEY");
    expect(safeToInstrument({ ...safe, type: "PRE_MONEY" }, []).kind).toBe(
      "SAFE_PRE_MONEY",
    );
    expect(safeToInstrument(safe, []).accruedInterest).toBeNull();
  });
});

describe("previewConversion", () => {
  it("converts principal + interest at the better of cap and discount", () => {
    // Cap price = 4,000,000 / 4,000,000 = 1.00; discount price = 2.00 × 0.8 = 1.60.
    const r = previewConversion(noteToInstrument(note, [], d("2026-01-01")), {
      conversionDate: d("2026-01-01"),
      roundPricePerShare: "2",
      companyCapitalization: 4_000_000n,
    });
    expect(r.currency).toBe("BRL");
    expect(r.conversionAmount).toBe("108000.00");
    expect(r.priceBasis).toBe("CAP");
    expect(r.shares).toBe("108000");
  });
});
