/**
 * Money is conserved across a conversion: what was outstanding as convertible
 * principal reappears as invested capital (SHARE ISSUANCE `amount`), plus the
 * accrued interest that converts with a note. The ledger rows mirror what the
 * Transactions writer posts (`issueConvertible` / `convertConvertible`), with
 * amounts produced by W6's conversion path.
 */
import {
  type LedgerEntry,
  buildCapTable,
  outstandingPrincipal,
  positionsAsOf,
  toDecimal,
} from "@/lib/captable";
import { describe, expect, it } from "vitest";
import {
  type NoteRowForConversion,
  type SafeRowForConversion,
  noteToInstrument,
  previewConversion,
  safeToInstrument,
} from "./conversion-preview";

const d = (iso: string) => new Date(`${iso}T00:00:00.000Z`);
let seq = 0n;
const row = (
  partial: Partial<LedgerEntry> & Pick<LedgerEntry, "type" | "kind">,
): LedgerEntry => {
  seq += 1n;
  return {
    id: `tx_${seq}`,
    sequence: seq,
    status: "POSTED",
    effectiveDate: d("2025-01-01"),
    quantity: 0n,
    currency: "USD",
    ...partial,
  };
};

/** totalInvested + outstanding convertible principal, in one currency. */
function moneyIn(ledger: LedgerEntry[], asOf: Date, currency: string) {
  const snapshot = positionsAsOf(ledger, asOf);
  const table = buildCapTable(snapshot, { view: "OUTSTANDING" });
  const principal =
    outstandingPrincipal(snapshot).get(currency) ?? toDecimal(0);
  return {
    invested: table.totalInvested,
    principal,
    total: table.totalInvested.plus(principal),
  };
}

/** Rows the ledger writer posts for an issued, then converted, instrument. */
function issueThenConvert(args: {
  kind: "CONVERTIBLE_NOTE" | "SAFE";
  instrumentId: string;
  holder: string;
  principal: string;
  currency: string;
  issueDate: Date;
  conversionDate: Date;
  conversionAmount: string;
  pricePerShare: string;
  shares: bigint;
}) {
  const link =
    args.kind === "SAFE"
      ? { safeId: args.instrumentId }
      : { convertibleNoteId: args.instrumentId };
  const issuance = row({
    type: "ISSUANCE",
    kind: args.kind,
    effectiveDate: args.issueDate,
    toStakeholderId: args.holder,
    amount: toDecimal(args.principal),
    currency: args.currency,
    ...link,
  });
  const conversion = row({
    type: "CONVERSION",
    kind: args.kind,
    effectiveDate: args.conversionDate,
    fromStakeholderId: args.holder,
    amount: toDecimal(args.conversionAmount),
    pricePerShare: toDecimal(args.pricePerShare),
    currency: args.currency,
    ...link,
  });
  const shares = row({
    type: "ISSUANCE",
    kind: "SHARE",
    effectiveDate: args.conversionDate,
    toStakeholderId: args.holder,
    shareClassId: "sc_pref",
    quantity: args.shares,
    pricePerShare: toDecimal(args.pricePerShare),
    amount: toDecimal(args.conversionAmount),
    currency: args.currency,
    parentTransactionId: conversion.id,
    ...link,
  });
  return { before: [issuance], after: [issuance, conversion, shares] };
}

describe("conversion conserves invested money", () => {
  it("note: principal moves to invested, plus the accrued interest", () => {
    const note: NoteRowForConversion = {
      id: "cn_1",
      stakeholderId: "sh_1",
      instrumentTemplateCode: "CONVERTIBLE_NOTE",
      capital: "100000",
      currency: "USD",
      conversionCap: "4000000",
      discountRate: "0.2",
      interestRate: "0.08",
      interestMethod: "SIMPLE",
      interestAccrual: null,
      issueDate: d("2025-01-01"),
      maturityDate: d("2027-01-01"),
      settledAt: null,
    };
    const conversionDate = d("2026-01-01");
    const preview = previewConversion(
      noteToInstrument(note, [], conversionDate),
      {
        conversionDate,
        roundPricePerShare: "2",
        companyCapitalization: 4_000_000n,
      },
    );
    const { before, after } = issueThenConvert({
      kind: "CONVERTIBLE_NOTE",
      instrumentId: note.id,
      holder: note.stakeholderId,
      principal: "100000",
      currency: "USD",
      issueDate: note.issueDate,
      conversionDate,
      conversionAmount: preview.conversionAmount,
      pricePerShare: preview.conversionPrice,
      shares: BigInt(preview.shares),
    });

    const pre = moneyIn(before, conversionDate, "USD");
    const post = moneyIn(after, conversionDate, "USD");

    expect(pre.principal.toFixed(2)).toBe("100000.00");
    expect(pre.invested.toFixed(2)).toBe("0.00");
    // The convertible is closed and its money now counts as invested.
    expect(post.principal.toFixed(2)).toBe("0.00");
    expect(post.invested.toFixed(2)).toBe("108000.00");
    // Conserved: total grows by exactly the interest that converted.
    expect(post.total.minus(pre.total).toFixed(2)).toBe(
      preview.accruedInterest,
    );
  });

  it("SAFE: invested + outstanding principal is unchanged", () => {
    const safe: SafeRowForConversion = {
      id: "safe_1",
      stakeholderId: "sh_2",
      type: "POST_MONEY",
      instrumentTemplateCode: null,
      capital: "500000",
      currency: "USD",
      valuationCap: "10000000",
      discountRate: null,
      issueDate: d("2025-01-01"),
    };
    const conversionDate = d("2026-01-01");
    const preview = previewConversion(safeToInstrument(safe, []), {
      conversionDate,
      roundPricePerShare: "2",
      companyCapitalization: 10_000_000n,
    });
    const { before, after } = issueThenConvert({
      kind: "SAFE",
      instrumentId: safe.id,
      holder: safe.stakeholderId,
      principal: "500000",
      currency: "USD",
      issueDate: safe.issueDate,
      conversionDate,
      conversionAmount: preview.conversionAmount,
      pricePerShare: preview.conversionPrice,
      shares: BigInt(preview.shares),
    });

    const pre = moneyIn(before, conversionDate, "USD");
    const post = moneyIn(after, conversionDate, "USD");

    expect(post.principal.toFixed(2)).toBe("0.00");
    expect(post.invested.toFixed(2)).toBe("500000.00");
    expect(post.total.equals(pre.total)).toBe(true);
  });

  it("does not count the CONVERSION row itself as invested", () => {
    const { after } = issueThenConvert({
      kind: "CONVERTIBLE_NOTE",
      instrumentId: "cn_2",
      holder: "sh_3",
      principal: "1000",
      currency: "USD",
      issueDate: d("2025-01-01"),
      conversionDate: d("2025-06-01"),
      conversionAmount: "1020",
      pricePerShare: "1",
      shares: 1020n,
    });
    // Only the SHARE ISSUANCE (1020) counts — not CONVERSION (1020) again.
    expect(moneyIn(after, d("2025-06-01"), "USD").invested.toFixed(2)).toBe(
      "1020.00",
    );
  });
});
