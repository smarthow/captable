import { describe, expect, test } from "vitest";
import { Decimal } from "../captable/decimal";
import {
  validateRoundStructure,
  validateTransactionStructure,
} from "./core-validation";
import { genericPack } from "./generic";
import { getPack, hasPack, listPacks, registerPack } from "./index";
import {
  contractContext,
  runPackContract,
  validRoundDraft,
  validShareIssuance,
} from "./pack-contract";

runPackContract(genericPack);

describe("registry", () => {
  test("falls back to GENERIC for unknown / empty codes", () => {
    expect(getPack("XX-UNKNOWN").code).toBe("GENERIC");
    expect(getPack(null).code).toBe("GENERIC");
    expect(getPack(undefined).code).toBe("GENERIC");
    expect(getPack("GENERIC")).toBe(genericPack);
  });

  test("register and resolve a pack; duplicates throw", () => {
    const testPack = { ...genericPack, code: "ZZ-TEST", label: "Test" };
    registerPack(testPack);
    expect(hasPack("ZZ-TEST")).toBe(true);
    expect(getPack("ZZ-TEST")).toBe(testPack);
    expect(listPacks().map((p) => p.code)).toContain("ZZ-TEST");
    expect(() => registerPack(testPack)).toThrow(/already registered/);
  });
});

describe("validateTransactionStructure", () => {
  const codes = (tx: Parameters<typeof validateTransactionStructure>[0]) =>
    validateTransactionStructure(tx).map((i) => i.code);

  test("valid share issuance", () => {
    expect(codes(validShareIssuance())).toEqual([]);
  });

  test("negative amount and price", () => {
    expect(
      codes(
        validShareIssuance({
          amount: new Decimal(-1),
          pricePerShare: new Decimal(-1),
        }),
      ),
    ).toEqual(["core.negative_amount", "core.negative_price"]);
  });

  test("zero quantity, missing receiver and class", () => {
    expect(
      codes(
        validShareIssuance({
          quantity: 0n,
          toStakeholderId: null,
          shareClassId: null,
        }),
      ),
    ).toEqual([
      "core.zero_quantity",
      "core.missing_to_stakeholder",
      "core.missing_share_class",
    ]);
  });

  test("debits require a from stakeholder", () => {
    for (const type of ["CANCELLATION", "REPURCHASE", "EXERCISE"] as const) {
      expect(
        codes(validShareIssuance({ type, toStakeholderId: null })),
      ).toEqual(["core.missing_from_stakeholder"]);
    }
  });

  test("option grant requires plan", () => {
    expect(
      codes(validShareIssuance({ kind: "OPTION", shareClassId: null })),
    ).toEqual(["core.missing_equity_plan"]);
  });

  test("convertible issuance requires positive principal; zero quantity OK", () => {
    expect(
      codes(
        validShareIssuance({
          kind: "SAFE",
          quantity: 0n,
          amount: new Decimal(0),
        }),
      ),
    ).toEqual(["core.missing_principal"]);
    expect(
      codes(
        validShareIssuance({
          kind: "CONVERTIBLE_NOTE",
          quantity: 0n,
          amount: new Decimal(100_000),
        }),
      ),
    ).toEqual([]);
  });

  test("convertible conversion must reference its source instrument", () => {
    const conv = {
      type: "CONVERSION" as const,
      kind: "SAFE" as const,
      quantity: 0n,
      fromStakeholderId: "sh_1",
      toStakeholderId: null,
    };
    expect(codes(validShareIssuance(conv))).toEqual([
      "core.missing_source_instrument",
    ]);
    expect(codes(validShareIssuance({ ...conv, safeId: "safe_1" }))).toEqual(
      [],
    );
  });

  test("transfer requires distinct from/to", () => {
    expect(codes(validShareIssuance({ type: "TRANSFER" }))).toEqual([
      "core.missing_from_stakeholder",
    ]);
    expect(
      codes(
        validShareIssuance({ type: "TRANSFER", fromStakeholderId: "sh_1" }),
      ),
    ).toEqual(["core.self_transfer"]);
    expect(
      codes(
        validShareIssuance({ type: "TRANSFER", fromStakeholderId: "sh_2" }),
      ),
    ).toEqual([]);
  });

  test("split requires class and positive ratio", () => {
    const split = {
      type: "SPLIT" as const,
      toStakeholderId: null,
      quantity: 0n,
    };
    expect(codes(validShareIssuance({ ...split, shareClassId: null }))).toEqual(
      ["core.missing_share_class", "core.invalid_split_ratio"],
    );
    expect(
      codes(
        validShareIssuance({
          ...split,
          splitNumerator: 2n,
          splitDenominator: 0n,
        }),
      ),
    ).toEqual(["core.invalid_split_ratio"]);
    expect(
      codes(
        validShareIssuance({
          ...split,
          splitNumerator: 2n,
          splitDenominator: 1n,
        }),
      ),
    ).toEqual([]);
  });

  test("return to pool requires plan", () => {
    const ret = { type: "RETURN_TO_POOL" as const, toStakeholderId: null };
    expect(codes(validShareIssuance(ret))).toEqual([
      "core.missing_equity_plan",
    ]);
    expect(
      codes(validShareIssuance({ ...ret, equityPlanId: "plan_1" })),
    ).toEqual([]);
  });
});

describe("validateRoundStructure", () => {
  const codes = (r: Parameters<typeof validateRoundStructure>[0]) =>
    validateRoundStructure(r).map((i) => i.code);

  test("valid draft", () => {
    expect(codes(validRoundDraft())).toEqual([]);
    expect(
      codes(
        validRoundDraft({
          shareClassId: null,
          newShareClass: { name: "Series A", kind: "PREFERRED" },
        }),
      ),
    ).toEqual([]);
  });

  test("invalid drafts", () => {
    expect(
      codes(
        validRoundDraft({
          shareClassId: null,
          pricePerShare: new Decimal(0),
          issuances: [{ shareClassId: "x", quantity: -1n }],
        }),
      ),
    ).toEqual([
      "core.invalid_price",
      "core.missing_share_class",
      "core.negative_quantity",
    ]);
    expect(
      codes(
        validRoundDraft({
          shareClassId: null,
          newShareClass: { name: " ", kind: "PREFERRED" },
          poolIncrease: -1n,
        }),
      ),
    ).toEqual(["core.missing_share_class_name", "core.negative_quantity"]);
  });
});

describe("generic compliance events", () => {
  const valuation = (expiresAt: Date | null) => ({
    id: "val_1",
    type: "INDEPENDENT_APPRAISAL",
    effectiveDate: new Date("2025-06-01T00:00:00Z"),
    expiresAt,
    fmvPerShare: new Decimal("0.5"),
  });

  test("no valuation, no events", () => {
    expect(genericPack.complianceEvents(contractContext())).toEqual([]);
  });

  test("valuation far from expiry: no events", () => {
    const ctx = contractContext({
      latestValuation: valuation(new Date("2026-06-01T00:00:00Z")),
    });
    expect(genericPack.complianceEvents(ctx)).toEqual([]);
  });

  test("valuation expiring within 30 days: warning with refs", () => {
    const ctx = contractContext({
      latestValuation: valuation(new Date("2026-01-15T00:00:00Z")),
    });
    const [event] = genericPack.complianceEvents(ctx);
    expect(event).toMatchObject({
      code: "core.valuation_expiry",
      severity: "warning",
      refs: ["val_1"],
    });
  });

  test("expired valuation: error", () => {
    const ctx = contractContext({
      latestValuation: valuation(new Date("2025-12-01T00:00:00Z")),
    });
    const [event] = genericPack.complianceEvents(ctx);
    expect(event?.severity).toBe("error");
    expect(event?.title).toBe("Valuation expired");
  });
});
