import { describe, expect, it } from "vitest";
import { type Scenario, allScenarios, scenarios } from "../fixtures/scenarios";
import {
  certificateNumbering,
  isFraction,
  issuedByClass,
  reservedByClass,
  sumDecimalStrings,
  toDate,
  toShares,
  validateScenarios,
} from "./plan";

const clone = (s: Scenario): Scenario => structuredClone(s);

const at = <T>(items: T[], index: number): T => {
  const item = items[index];
  if (item === undefined) throw new Error(`No item at index ${index}`);
  return item;
};

describe("e2e scenarios", () => {
  it("are all valid", () => {
    expect(() => validateScenarios(allScenarios)).not.toThrow();
  });

  it("scenario 3 parent has 10,000,000 authorized shares at $0.00001 par", () => {
    const [common] = scenarios.groupParent.shareClasses;
    expect(common?.authorized).toBe("10000000");
    expect(common?.parValue).toEqual({ amount: "0.00001", currency: "USD" });
  });

  it("scenario 3 subsidiary is 100% owned by the parent and uses BRL", () => {
    expect(scenarios.groupSubsidiary.parent).toEqual({
      scenario: "group-parent",
      ownershipPct: "1",
    });
    expect(scenarios.groupSubsidiary.company.functionalCurrency).toBe("BRL");
  });

  it("scenario 1 has two post-money SAFEs and a seed round", () => {
    expect(scenarios.usStartup.safes.map((s) => s.type)).toEqual([
      "POST_MONEY",
      "POST_MONEY",
    ]);
    expect(scenarios.usStartup.rounds.map((r) => r.name)).toEqual(["Seed"]);
  });

  it("scenario 2 has an investimento-anjo contract", () => {
    expect(scenarios.brLtda.convertibles[0]?.instrument).toBe(
      "BR_INVESTIMENTO_ANJO",
    );
  });
});

describe("plan helpers", () => {
  it("parses dates as UTC midnight and rejects garbage", () => {
    expect(toDate("2026-11-12").toISOString()).toBe("2026-11-12T00:00:00.000Z");
    expect(() => toDate("12/11/2026")).toThrow();
  });

  it("parses share counts as bigint", () => {
    expect(toShares("10000000")).toBe(10_000_000n);
    expect(() => toShares("1.5")).toThrow();
    expect(() => toShares("-1")).toThrow();
  });

  it("totals issued shares including priced rounds", () => {
    const issued = issuedByClass(scenarios.usStartup);
    expect(issued.get("common")).toBe(8_000_000n);
    expect(issued.get("seed")).toBe(1_600_000n);
    expect(reservedByClass(scenarios.usStartup).get("common")).toBe(1_000_000n);
  });

  it("rejects issuance above authorized shares", () => {
    const s = clone(scenarios.groupParent);
    s.shares[0] = { ...at(s.shares, 0), quantity: "9000000" };
    expect(() => validateScenarios([s])).toThrow(/exceeds authorized/);
  });

  it("rejects option grants above the pool", () => {
    const s = clone(scenarios.usStartup);
    s.options[0] = { ...at(s.options, 0), quantity: "2000000" };
    expect(() => validateScenarios([s])).toThrow();
  });

  it("rejects unknown references", () => {
    const s = clone(scenarios.brLtda);
    s.shares[0] = { ...at(s.shares, 0), stakeholder: "nobody" };
    expect(() => validateScenarios([s])).toThrow(/unknown stakeholder/);
  });

  it("rejects extra members from scenarios seeded later", () => {
    const s = clone(scenarios.brLtda);
    s.extraMembers = [{ scenario: "group-parent", title: "Admin" }];
    expect(() => validateScenarios([s, scenarios.groupParent])).toThrow(
      /must be seeded first/,
    );
  });

  it("rejects subsidiaries seeded before their parent", () => {
    expect(() =>
      validateScenarios([scenarios.groupSubsidiary, scenarios.groupParent]),
    ).toThrow(/must be seeded first/);
  });

  it("rejects non-reserved e-mail domains and duplicates", () => {
    const s = clone(scenarios.brLtda);
    s.stakeholders[0] = { ...at(s.stakeholders, 0), email: "x@gmail.com" };
    expect(() => validateScenarios([s])).toThrow(/\.example/);
    expect(() =>
      validateScenarios([scenarios.brLtda, clone(scenarios.brLtda)]),
    ).toThrow(/Duplicate/);
  });

  it("rejects percentages that are not fractions", () => {
    const s = clone(scenarios.usStartup);
    s.safes[1] = { ...at(s.safes, 1), discountRate: "20" };
    expect(() => validateScenarios([s])).toThrow(/fraction/);
    expect(isFraction("0.2")).toBe(true);
    expect(isFraction("0", { allowZero: false })).toBe(false);
  });

  it("derives certificate numbering per class", () => {
    const numbering = certificateNumbering(scenarios.usStartup);
    expect(numbering.get("common")).toEqual({ prefix: "CS", next: 3 });
    expect(numbering.get("seed")).toEqual({ prefix: "PS", next: 2 });
    expect(certificateNumbering(scenarios.brLtda).get("quotas")).toEqual({
      prefix: "Q",
      next: 3,
    });
  });

  it("sums decimal strings exactly", () => {
    expect(sumDecimalStrings(["0.1", "0.2"])).toBe("0.3");
    expect(sumDecimalStrings(["2000000.00", "750000.5"])).toBe("2750000.50");
    expect(sumDecimalStrings(["0.00001", "0.00001"])).toBe("0.00002");
    expect(sumDecimalStrings(["7", "8"])).toBe("15");
  });

  it("rejects malformed certificate ids", () => {
    const s = clone(scenarios.brLtda);
    s.shares[0] = { ...at(s.shares, 0), certificateId: "Q1" };
    expect(() => certificateNumbering(s)).toThrow(/<prefix>-<n>/);
  });

  it("rejects invalid money", () => {
    const s = clone(scenarios.usStartup);
    s.safes[0] = {
      ...at(s.safes, 0),
      capital: { amount: "1,000", currency: "USD" },
    };
    expect(() => validateScenarios([s])).toThrow(/invalid decimal/);
  });
});
