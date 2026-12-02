import { describe, expect, test } from "vitest";
import type { ShareClassState } from "../jurisdictions/types";
import { availableAuthorized, checkAuthorizedShares } from "./authorized";
import { d } from "./test-utils";

const common: ShareClassState = {
  id: "common",
  name: "Common",
  kind: "COMMON",
  authorizedShares: 10_000_000n,
  issued: 8_000_000n,
  reserved: 1_500_000n,
  parValue: d("0.00001"),
};

describe("checkAuthorizedShares", () => {
  test("within authorized: no issues", () => {
    expect(
      checkAuthorizedShares({
        shareClasses: [common],
        proposed: [{ shareClassId: "common", quantity: 500_000n }],
      }),
    ).toEqual([]);
  });

  test("exceeding authorized is a core error with the overage", () => {
    const [issue] = checkAuthorizedShares({
      shareClasses: [common],
      proposed: [
        { shareClassId: "common", quantity: 400_000n },
        { shareClassId: "common", quantity: 200_000n },
      ],
    });
    expect(issue).toMatchObject({
      code: "core.authorized_exceeded",
      severity: "error",
      shareClassId: "common",
    });
    expect(issue?.message).toBe(
      "Common: issued 8000000 + reserved 1500000 + proposed 600000 = 10100000 exceeds 10000000 authorized by 100000.",
    );
  });

  test("already over-issued classes are flagged even with nothing proposed", () => {
    expect(
      checkAuthorizedShares({
        shareClasses: [{ ...common, issued: 9_000_000n }],
        proposed: [],
      }),
    ).toHaveLength(1);
  });

  test("unknown class and negative quantity", () => {
    const codes = checkAuthorizedShares({
      shareClasses: [common],
      proposed: [
        { shareClassId: "nope", quantity: 1n },
        { shareClassId: "common", quantity: -1n },
      ],
    }).map((i) => i.code);
    expect(codes).toEqual([
      "core.unknown_share_class",
      "core.negative_quantity",
    ]);
  });

  test("pack hook receives the core issues and decides the result", () => {
    const input = {
      shareClasses: [common],
      proposed: [{ shareClassId: "common", quantity: 1_000_000n }],
    };
    const result = checkAuthorizedShares(input, {
      checkAuthorizedShares: (i, core) => {
        expect(i).toBe(input);
        return [
          ...core.map((c) => ({ ...c, severity: "warning" as const })),
          { code: "test.extra", severity: "info" as const, message: "extra" },
        ];
      },
    });
    expect(result.map((r) => [r.code, r.severity])).toEqual([
      ["core.authorized_exceeded", "warning"],
      ["test.extra", "info"],
    ]);
  });

  test("pack without hook keeps the core result", () => {
    expect(
      checkAuthorizedShares({ shareClasses: [common], proposed: [] }, {}),
    ).toEqual([]);
  });
});

describe("availableAuthorized", () => {
  test("never negative", () => {
    const m = availableAuthorized({
      shareClasses: [common, { ...common, id: "over", issued: 20_000_000n }],
    });
    expect(m.get("common")).toBe(500_000n);
    expect(m.get("over")).toBe(0n);
  });
});
