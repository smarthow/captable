import { Prisma, type SecurityTransaction } from "@prisma/client";
import { describe, expect, test } from "vitest";
import { ledgerEntriesFromPrisma, ledgerEntryFromPrisma } from "./from-prisma";
import { buildCapTable } from "./ownership";
import { outstandingPrincipal, positionsAsOf } from "./positions";
import { d, date, entry } from "./test-utils";

const asStrings = (m: Record<string, { toString(): string }>) =>
  Object.fromEntries(Object.entries(m).map(([k, v]) => [k, v.toString()]));

describe("mixed-currency invested totals (USD company)", () => {
  const usd = entry({
    type: "ISSUANCE",
    kind: "SHARE",
    toStakeholderId: "a",
    shareClassId: "common",
    quantity: 100n,
    amount: d("100"),
    currency: "USD",
  });
  const brl = (amountInFunctionalCurrency?: string) =>
    entry({
      type: "ISSUANCE",
      kind: "SHARE",
      toStakeholderId: "b",
      shareClassId: "common",
      quantity: 100n,
      amount: d("500"),
      currency: "BRL",
      amountInFunctionalCurrency: amountInFunctionalCurrency
        ? d(amountInFunctionalCurrency)
        : null,
    });

  test("foreign cash without FX stays out of the functional total and is flagged", () => {
    const snap = positionsAsOf([usd, brl()], date("2025-12-31"), {
      functionalCurrency: "USD",
    });
    expect(asStrings(snap.investedByStakeholder)).toEqual({ a: "100" });
    expect(snap.investedInOtherCurrencies).toBe(true);

    const t = buildCapTable(snap, { view: "OUTSTANDING" });
    expect(t.functionalCurrency).toBe("USD");
    expect(t.totalInvested.toString()).toBe("100");
    expect(asStrings(t.investedByCurrency ?? {})).toEqual({
      USD: "100",
      BRL: "500",
    });
    expect(t.investedInOtherCurrencies).toBe(true);
    const b = t.rows.find((r) => r.stakeholderId === "b");
    expect(b?.invested.toString()).toBe("0");
    expect(asStrings(b?.investedByCurrency ?? {})).toEqual({ BRL: "500" });
  });

  test("foreign cash with stored FX is converted into the functional total", () => {
    const t = buildCapTable(
      positionsAsOf([usd, brl("95.5")], date("2025-12-31"), {
        functionalCurrency: "USD",
      }),
      { view: "OUTSTANDING" },
    );
    expect(t.totalInvested.toString()).toBe("195.5");
    expect(t.investedInOtherCurrencies).toBe(false);
    expect(asStrings(t.investedByCurrency ?? {})).toEqual({
      USD: "100",
      BRL: "500",
    });
    expect(
      t.rows.find((r) => r.stakeholderId === "b")?.invested.toString(),
    ).toBe("95.5");
  });

  test("without functionalCurrency the first issuance's currency is used (legacy)", () => {
    const single = positionsAsOf([usd], date("2025-12-31"));
    expect(single.functionalCurrency).toBe("USD");
    expect(single.investedInOtherCurrencies).toBe(false);

    const brlFirst = positionsAsOf(
      [{ ...brl(), sequence: 0n }, usd],
      date("2025-12-31"),
    );
    expect(brlFirst.functionalCurrency).toBe("BRL");
    expect(asStrings(brlFirst.investedByStakeholder)).toEqual({ b: "500" });
    expect(brlFirst.investedInOtherCurrencies).toBe(true);
  });

  test("no issuances: no functional currency, nothing flagged", () => {
    const t = buildCapTable(positionsAsOf([], date("2025-01-01")), {
      view: "FULLY_DILUTED",
    });
    expect(t.functionalCurrency).toBeNull();
    expect(t.investedByCurrency).toEqual({});
    expect(t.investedInOtherCurrencies).toBe(false);
    expect(t.totalInvested.toString()).toBe("0");
  });
});

describe("conversion of a foreign-currency note in a USD company", () => {
  const note = entry({
    type: "ISSUANCE",
    kind: "CONVERTIBLE_NOTE",
    toStakeholderId: "angel",
    convertibleNoteId: "note_1",
    amount: d("50000"),
    currency: "BRL",
    effectiveDate: date("2024-01-01"),
  });
  const conversion = entry({
    type: "CONVERSION",
    kind: "CONVERTIBLE_NOTE",
    fromStakeholderId: "angel",
    convertibleNoteId: "note_1",
    amount: d("54000"),
    currency: "BRL",
    effectiveDate: date("2025-01-01"),
  });
  const shares = (amountInFunctionalCurrency?: string) =>
    entry({
      type: "ISSUANCE",
      kind: "SHARE",
      toStakeholderId: "angel",
      shareClassId: "seed",
      quantity: 10_800n,
      amount: d("54000"),
      currency: "BRL",
      parentTransactionId: conversion.id,
      effectiveDate: date("2025-01-01"),
      amountInFunctionalCurrency: amountInFunctionalCurrency
        ? d(amountInFunctionalCurrency)
        : null,
    });
  const founder = entry({
    type: "ISSUANCE",
    kind: "SHARE",
    toStakeholderId: "founder",
    shareClassId: "common",
    quantity: 1_000_000n,
    amount: d("10"),
    currency: "USD",
    effectiveDate: date("2023-06-01"),
  });

  test("principal is reported per currency before conversion", () => {
    const before = positionsAsOf([founder, note], date("2024-06-30"), {
      functionalCurrency: "USD",
    });
    expect(asStrings(Object.fromEntries(outstandingPrincipal(before)))).toEqual(
      {
        BRL: "50000",
      },
    );
    expect(before.investedInOtherCurrencies).toBe(false);
  });

  test("converted shares in BRL without FX: not added to the USD total, flagged", () => {
    const t = buildCapTable(
      positionsAsOf([founder, note, conversion, shares()], date("2025-12-31"), {
        functionalCurrency: "USD",
      }),
      { view: "OUTSTANDING" },
    );
    expect(t.totalInvested.toString()).toBe("10");
    expect(asStrings(t.investedByCurrency ?? {})).toEqual({
      USD: "10",
      BRL: "54000",
    });
    expect(t.investedInOtherCurrencies).toBe(true);
    expect(
      t.rows.find((r) => r.stakeholderId === "angel")?.sharesByClass,
    ).toEqual({
      seed: 10_800n,
    });
  });

  test("converted shares with stored FX count in USD", () => {
    const t = buildCapTable(
      positionsAsOf(
        [founder, note, conversion, shares("10800")],
        date("2025-12-31"),
        { functionalCurrency: "USD" },
      ),
      { view: "OUTSTANDING" },
    );
    expect(t.totalInvested.toString()).toBe("10810");
    expect(t.investedInOtherCurrencies).toBe(false);
  });
});

describe("ledgerEntryFromPrisma", () => {
  test("carries the optional functional-currency amount", () => {
    const row = {
      id: "tx_1",
      sequence: 1n,
      type: "ISSUANCE",
      kind: "SHARE",
      status: "POSTED",
      effectiveDate: date("2025-01-01"),
      quantity: 10n,
      pricePerShare: new Prisma.Decimal("1"),
      amount: new Prisma.Decimal("50"),
      currency: "BRL",
    } as unknown as SecurityTransaction;
    expect(ledgerEntryFromPrisma(row).amountInFunctionalCurrency).toBeNull();
    expect(
      ledgerEntryFromPrisma(row, {
        amountInFunctionalCurrency: new Prisma.Decimal("9.5"),
      }).amountInFunctionalCurrency?.toString(),
    ).toBe("9.5");
  });
});

describe("ledgerEntryFromPrisma used directly as an Array.map callback", () => {
  test("the index argument is ignored", () => {
    const rows = [
      {
        id: "tx_1",
        sequence: 1n,
        type: "ISSUANCE",
        kind: "SHARE",
        status: "POSTED",
        effectiveDate: date("2025-01-01"),
        quantity: 10n,
        amount: new Prisma.Decimal("50"),
        currency: "BRL",
      },
    ] as unknown as SecurityTransaction[];
    const [e] = rows.map(ledgerEntryFromPrisma);
    expect(e?.id).toBe("tx_1");
    expect(e?.amountInFunctionalCurrency).toBeNull();
  });
});

describe("ledgerEntriesFromPrisma (stored FX from the linked Investment)", () => {
  const row = (
    currency: string,
    investment: { amount: string; currency: string } | null,
  ) =>
    ({
      id: `tx_${currency}`,
      sequence: 1n,
      type: "ISSUANCE",
      kind: "SHARE",
      status: "POSTED",
      effectiveDate: date("2025-01-01"),
      quantity: 10n,
      amount: new Prisma.Decimal("500"),
      currency,
      investmentId: investment ? "inv_1" : null,
      investment: investment
        ? {
            amount: new Prisma.Decimal(investment.amount),
            currency: investment.currency,
          }
        : null,
    }) as unknown as Parameters<typeof ledgerEntriesFromPrisma>[0][number];

  test("foreign row linked to a functional-currency investment gets its amount", () => {
    const [e] = ledgerEntriesFromPrisma(
      [row("BRL", { amount: "95.5", currency: "USD" })],
      "USD",
    );
    expect(e?.amountInFunctionalCurrency?.toString()).toBe("95.5");
  });

  test("no FX for functional rows, unlinked rows, or investments in other currencies", () => {
    const entries = ledgerEntriesFromPrisma(
      [
        row("USD", { amount: "500", currency: "USD" }),
        row("BRL", null),
        row("BRL", { amount: "500", currency: "BRL" }),
      ],
      "USD",
    );
    expect(entries.map((e) => e.amountInFunctionalCurrency)).toEqual([
      null,
      null,
      null,
    ]);
  });

  test("end to end: mapped rows convert in positionsAsOf", () => {
    const snap = positionsAsOf(
      ledgerEntriesFromPrisma(
        [
          {
            ...row("BRL", { amount: "95.5", currency: "USD" }),
            toStakeholderId: "b",
            shareClassId: "c",
          },
        ],
        "USD",
      ),
      date("2025-12-31"),
      { functionalCurrency: "USD" },
    );
    expect(snap.investedByStakeholder.b?.toString()).toBe("95.5");
    expect(snap.investedInOtherCurrencies).toBe(false);
  });
});
