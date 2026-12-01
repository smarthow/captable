import { describe, expect, test } from "vitest";
import { checkAuthorizedShares } from "./authorized";
import { buildCapTable } from "./ownership";
import { positionsAsOf } from "./positions";
import { shareClassStatesAsOf } from "./share-classes";
import { d, date, entry } from "./test-utils";

const ledger = [
  entry({
    type: "ISSUANCE",
    kind: "SHARE",
    toStakeholderId: "f",
    shareClassId: "common",
    quantity: 7_000n,
    amount: d("70"),
  }),
  entry({
    type: "ISSUANCE",
    kind: "SHARE",
    toStakeholderId: "i",
    shareClassId: "pref",
    quantity: 1_000n,
    amount: d("100000.50"),
  }),
  entry({
    type: "ISSUANCE",
    kind: "SHARE",
    toStakeholderId: "i",
    shareClassId: "pref",
    quantity: 500n,
    amount: d("50000"),
  }),
  entry({
    type: "TRANSFER",
    kind: "SHARE",
    fromStakeholderId: "f",
    toStakeholderId: "g",
    shareClassId: "common",
    quantity: 1_000n,
  }),
  entry({
    type: "ISSUANCE",
    kind: "OPTION",
    toStakeholderId: "e",
    equityPlanId: "plan",
    optionId: "o1",
    quantity: 300n,
  }),
];
const snapshot = positionsAsOf(ledger, date("2025-12-31"), {
  equityPlans: [{ id: "plan", shareClassId: "common", reserved: 1_000n }],
});

describe("shareClassStatesAsOf", () => {
  test("issued per class and reserved = grants + available pool", () => {
    const states = shareClassStatesAsOf(snapshot, [
      {
        id: "common",
        name: "Common",
        kind: "COMMON",
        authorizedShares: 10_000n,
        parValue: d("0.0001"),
      },
      {
        id: "pref",
        name: "Seed",
        kind: "PREFERRED",
        authorizedShares: 1_500n,
        parValue: d("0.0001"),
      },
      {
        id: "empty",
        name: "B",
        kind: "PREFERRED",
        authorizedShares: 0n,
        parValue: d("0"),
      },
    ]);
    expect(states.map((s) => [s.id, s.issued, s.reserved])).toEqual([
      ["common", 7_000n, 1_000n],
      ["pref", 1_500n, 0n],
      ["empty", 0n, 0n],
    ]);
    // feeds the authorized-shares check directly
    expect(
      checkAuthorizedShares({
        shareClasses: states,
        proposed: [{ shareClassId: "pref", quantity: 1n }],
      })[0]?.code,
    ).toBe("core.authorized_exceeded");
  });
});

describe("invested", () => {
  test("tracks cash paid on share issuances; transfers don't move it", () => {
    expect(
      Object.fromEntries(
        Object.entries(snapshot.investedByStakeholder).map(([k, v]) => [
          k,
          v.toString(),
        ]),
      ),
    ).toEqual({
      f: "70",
      i: "150000.5",
    });
    const t = buildCapTable(snapshot, { view: "OUTSTANDING" });
    expect(
      t.rows.find((r) => r.stakeholderId === "g")?.invested.toString(),
    ).toBe("0");
    expect(
      t.rows.find((r) => r.stakeholderId === "i")?.invested.toString(),
    ).toBe("150000.5");
    expect(t.totalInvested.toString()).toBe("150070.5");
  });
});

describe("totalInvested", () => {
  test("includes holders who have fully exited", () => {
    const exitLedger = [
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "x",
        shareClassId: "common",
        quantity: 10n,
        amount: d("5"),
      }),
      entry({
        type: "ISSUANCE",
        kind: "SHARE",
        toStakeholderId: "y",
        shareClassId: "common",
        quantity: 10n,
        amount: d("7"),
      }),
      entry({
        type: "TRANSFER",
        kind: "SHARE",
        fromStakeholderId: "x",
        toStakeholderId: "y",
        quantity: 10n,
      }),
    ];
    const t = buildCapTable(positionsAsOf(exitLedger, date("2025-12-31")), {
      view: "OUTSTANDING",
    });
    expect(t.rows.map((r) => r.stakeholderId)).toEqual(["y"]);
    expect(t.rows[0]?.invested.toString()).toBe("7");
    expect(t.totalInvested.toString()).toBe("12");
  });
});
