import type { LedgerEntry } from "@/lib/captable/types";
import { Prisma } from "@prisma/client";
import { describe, expect, test, vi } from "vitest";
import { type PackFacts, loadPackFacts, packFactsAsOf } from "./pack-facts";
import { fakeDb } from "./test-fixtures";

const D = (v: string) => new Prisma.Decimal(v);
const day = (iso: string) => new Date(`${iso}T00:00:00Z`);

describe("loadPackFacts", () => {
  test("maps every source and scopes queries to the company", async () => {
    const db = fakeDb();
    const facts = await loadPackFacts(db as never, "co_1");

    expect(db.shareClass.findMany).toHaveBeenCalledWith({
      where: { companyId: "co_1", authorizedInCharter: true },
      select: { id: true },
    });
    expect(db.share.findMany.mock.calls[0]?.[0].where).toEqual({
      companyId: "co_1",
      status: { in: ["ACTIVE", "SIGNED"] },
    });
    expect(db.fundingRound.findMany.mock.calls[0]?.[0].where).toEqual({
      companyId: "co_1",
      status: { not: "SCENARIO" },
    });

    expect(facts.incorporationDate).toEqual(day("2020-01-15"));
    expect(facts.charter).toEqual({
      amendedAndRestated: true,
      effectiveDate: day("2024-03-01"),
      authorizedClassIds: ["common", "seriesA"],
    });
    expect(
      facts.valuations.map((v) => [v.id, v.fmvPerShare.toString()]),
    ).toEqual([
      ["v2", "1.25"],
      ["v1", "0.8"],
    ]);
    expect(facts.shareGrants.map((g) => [g.id, g.hasVesting])).toEqual([
      ["s1", true],
      ["s2", false],
    ]);
    // REPAID note without settledAt can't be placed in time → dropped.
    expect(facts.convertibles.map((c) => [c.id, c.kind])).toEqual([
      ["safe1", "SAFE"],
      ["n1", "CONVERTIBLE_NOTE"],
      ["n2", "CONVERTIBLE_NOTE"],
    ]);
  });

  test("no settings row → charter unknown (null)", async () => {
    const facts = await loadPackFacts(
      fakeDb({ settings: null, company: null }) as never,
      "co_1",
    );
    expect(facts.charter).toBeNull();
    expect(facts.incorporationDate).toBeNull();
  });
});

describe("packFactsAsOf", () => {
  const entry = (over: Partial<LedgerEntry>): LedgerEntry => ({
    id: Math.random().toString(36),
    sequence: 1n,
    type: "ISSUANCE",
    kind: "SHARE",
    status: "POSTED",
    effectiveDate: day("2025-01-01"),
    quantity: 1n,
    currency: "USD",
    ...over,
  });

  const facts = async (): Promise<PackFacts> =>
    loadPackFacts(fakeDb() as never, "co_1");

  test("valuations and latest valuation as of the date", async () => {
    const f = await facts();
    expect(packFactsAsOf(f, [], day("2025-01-01")).latestValuation?.id).toBe(
      "v1",
    );
    expect(packFactsAsOf(f, [], day("2025-07-01")).latestValuation?.id).toBe(
      "v2",
    );
    const early = packFactsAsOf(f, [], day("2024-01-01"));
    expect(early.valuations).toEqual([]);
    expect(early.latestValuation).toBeNull();
  });

  test("charter passes through; unknown charter is undefined", async () => {
    const f = await facts();
    expect(
      packFactsAsOf(f, [], day("2025-01-01")).charter?.authorizedClassIds,
    ).toEqual(["common", "seriesA"]);
    expect(
      packFactsAsOf({ ...f, charter: null }, [], day("2025-01-01")).charter,
    ).toBeUndefined();
  });

  test("restricted grants issued by the date", async () => {
    const f = await facts();
    expect(
      packFactsAsOf(f, [], day("2024-12-31")).restrictedGrants?.map(
        (g) => g.id,
      ),
    ).toEqual(["s1"]);
    expect(
      packFactsAsOf(f, [], day("2025-12-31")).restrictedGrants?.map(
        (g) => g.id,
      ),
    ).toEqual(["s1", "s2"]);
  });

  test("offerings: first sale = earliest posted issuance; amount in round currency only", async () => {
    const f = await facts();
    const ledger = [
      entry({
        fundingRoundId: "seed",
        effectiveDate: day("2025-03-10"),
        amount: D("500000"),
      }),
      entry({
        fundingRoundId: "seed",
        effectiveDate: day("2025-02-20"),
        amount: D("250000"),
      }),
      entry({
        fundingRoundId: "seed",
        effectiveDate: day("2025-02-25"),
        amount: D("999"),
        currency: "BRL",
      }),
      entry({
        fundingRoundId: "seed",
        effectiveDate: day("2025-02-01"),
        status: "DRAFT",
        amount: D("1"),
      }),
      entry({
        fundingRoundId: "seed",
        effectiveDate: day("2025-02-01"),
        type: "TRANSFER",
        amount: D("1"),
      }),
      entry({
        fundingRoundId: "a",
        effectiveDate: day("2026-01-05"),
        amount: D("1"),
      }),
      entry({
        fundingRoundId: "unknown",
        effectiveDate: day("2025-01-05"),
        amount: D("1"),
      }),
    ];
    const offerings =
      packFactsAsOf(f, ledger, day("2025-12-31")).offerings ?? [];
    expect(offerings).toHaveLength(1);
    expect(offerings[0]?.name).toBe("Seed");
    expect(offerings[0]).toMatchObject({
      id: "seed",
      firstSaleDate: day("2025-02-20"),
      currency: "USD",
      kind: "SEED",
    });
    expect(offerings[0]?.amount.toString()).toBe("750000");
    // Series A sold only later; with no roundType the name is the kind.
    const later = packFactsAsOf(f, ledger, day("2026-12-31")).offerings ?? [];
    expect(later.find((o) => o.id === "a")?.kind).toBe("Series A");
  });

  test("convertibles issued and not yet settled", async () => {
    const f = await facts();
    expect(
      packFactsAsOf(f, [], day("2024-12-31")).convertibles?.map((c) => c.id),
    ).toEqual(["safe1", "n1", "n2"]);
    const after = packFactsAsOf(f, [], day("2025-12-31")).convertibles ?? [];
    expect(after.map((c) => c.id)).toEqual(["safe1", "n1"]);
    expect(after[1]).toMatchObject({
      templateCode: "BR_MUTUO_CONVERSIVEL",
      currency: "BRL",
      maturityDate: day("2026-08-01"),
    });
    expect(after[1]).not.toHaveProperty("settledAt");
  });

  test("grants carry the holder's display name", async () => {
    const grants =
      packFactsAsOf(await facts(), [], day("2025-12-31")).restrictedGrants ??
      [];
    expect(grants.map((g) => g.stakeholderName)).toEqual([
      "Founder One",
      "Investor One",
    ]);
  });

  test("never returns snapshot or settings keys (they must come from the ledger)", async () => {
    const out = packFactsAsOf(await facts(), [], day("2025-12-31"));
    for (const key of [
      "asOf",
      "companyId",
      "jurisdictionCode",
      "entityType",
      "functionalCurrency",
      "shareClasses",
      "poolReserved",
    ]) {
      expect(out).not.toHaveProperty(key);
    }
  });

  test("leaves unsourced facts undefined", async () => {
    const out = packFactsAsOf(await facts(), [], day("2025-12-31")) as Record<
      string,
      unknown
    >;
    for (const key of [
      "capital",
      "corporateActs",
      "asConvertedByClass",
      "asConvertedOutstanding",
    ]) {
      expect(out[key]).toBeUndefined();
    }
  });
});
