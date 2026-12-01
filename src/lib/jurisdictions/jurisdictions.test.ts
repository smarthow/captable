import { Decimal } from "decimal.js";
import { describe, expect, test } from "vitest";
import { validateTransactionStructure } from "./core-validation";
import { genericPack } from "./generic";
import { getPack, hasPack, listPacks, registerPack } from "./index";
import {
  contractContext,
  runPackContract,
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
      codes(validShareIssuance({ amount: new Decimal(-1), pricePerShare: new Decimal(-1) })),
    ).toEqual(["core.negative_amount", "core.negative_price"]);
  });

  test("zero quantity and missing stakeholder / class", () => {
    expect(
      codes(validShareIssuance({ quantity: 0n, stakeholderId: null, shareClassId: null })),
    ).toEqual(["core.zero_quantity", "core.missing_stakeholder", "core.missing_share_class"]);
  });

  test("option grant requires plan", () => {
    expect(codes(validShareIssuance({ kind: "OPTION", shareClassId: null }))).toEqual([
      "core.missing_equity_plan",
    ]);
  });

  test("convertible issuance requires positive principal, zero quantity OK", () => {
    expect(codes(validShareIssuance({ kind: "SAFE", quantity: 0n, amount: new Decimal(0) }))).toEqual([
      "core.missing_principal",
    ]);
    expect(codes(validShareIssuance({ kind: "CONVERTIBLE_NOTE", quantity: 0n, amount: new Decimal(100_000) }))).toEqual([]);
  });

  test("conversion may have zero quantity on the closing row", () => {
    expect(codes(validShareIssuance({ type: "CONVERSION", kind: "SAFE", quantity: 0n }))).toEqual([]);
  });

  test("transfer requires a different counterparty", () => {
    expect(codes(validShareIssuance({ type: "TRANSFER" }))).toEqual(["core.missing_counterparty"]);
    expect(codes(validShareIssuance({ type: "TRANSFER", counterpartyStakeholderId: "sh_1" }))).toEqual([
      "core.self_transfer",
    ]);
    expect(codes(validShareIssuance({ type: "TRANSFER", counterpartyStakeholderId: "sh_2" }))).toEqual([]);
  });

  test("split requires class and positive ratio", () => {
    expect(
      codes(validShareIssuance({ type: "SPLIT", stakeholderId: null, shareClassId: null, quantity: 0n })),
    ).toEqual(["core.missing_share_class", "core.invalid_split_ratio"]);
    expect(
      codes(validShareIssuance({ type: "SPLIT", stakeholderId: null, quantity: 0n, splitNumerator: 2n, splitDenominator: 0n })),
    ).toEqual(["core.invalid_split_ratio"]);
    expect(
      codes(validShareIssuance({ type: "SPLIT", stakeholderId: null, quantity: 0n, splitNumerator: 2n, splitDenominator: 1n })),
    ).toEqual([]);
  });

  test("return to pool requires plan", () => {
    expect(codes(validShareIssuance({ type: "RETURN_TO_POOL", stakeholderId: null }))).toEqual([
      "core.missing_equity_plan",
    ]);
    expect(codes(validShareIssuance({ type: "RETURN_TO_POOL", equityPlanId: "plan_1" }))).toEqual([]);
  });
});

describe("generic compliance events", () => {
  const valuation = (expiresAt: Date | null) => ({
    type: "INDEPENDENT_APPRAISAL",
    effectiveDate: new Date("2025-06-01T00:00:00Z"),
    expiresAt,
    fmvPerShare: new Decimal("0.5"),
  });

  test("no valuation, no events", () => {
    expect(genericPack.complianceEvents(contractContext())).toEqual([]);
  });

  test("valuation far from expiry: no events", () => {
    const ctx = contractContext({ latestValuation: valuation(new Date("2026-06-01T00:00:00Z")) });
    expect(genericPack.complianceEvents(ctx)).toEqual([]);
  });

  test("valuation expiring within 30 days: warning", () => {
    const ctx = contractContext({ latestValuation: valuation(new Date("2026-01-15T00:00:00Z")) });
    const [event] = genericPack.complianceEvents(ctx);
    expect(event?.severity).toBe("warning");
  });

  test("expired valuation: error", () => {
    const ctx = contractContext({ latestValuation: valuation(new Date("2025-12-01T00:00:00Z")) });
    const [event] = genericPack.complianceEvents(ctx);
    expect(event?.severity).toBe("error");
    expect(event?.title).toBe("Valuation expired");
  });
});
