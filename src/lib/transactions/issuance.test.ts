import { Decimal } from "@/lib/captable/decimal";
import { describe, expect, it } from "vitest";
import {
  describeMaterialChanges,
  ledgerStatusFor,
  materialChanges,
} from "./issuance";

describe("ledgerStatusFor", () => {
  it("keeps drafts and pending records off the posted ledger", () => {
    expect(ledgerStatusFor("DRAFT")).toBe("DRAFT");
    expect(ledgerStatusFor("PENDING")).toBe("PENDING_APPROVAL");
  });

  it("posts every issued status", () => {
    for (const status of [
      "ACTIVE",
      "SIGNED",
      "EXERCISED",
      "CANCELLED",
      "CONVERTED",
      "REPAID",
    ]) {
      expect(ledgerStatusFor(status)).toBe("POSTED");
    }
  });
});

describe("materialChanges", () => {
  const posted = {
    kind: "SHARE",
    toStakeholderId: "sh_1",
    shareClassId: "cls_1",
    equityPlanId: null,
    quantity: 1000n,
    pricePerShare: new Decimal("1.500"),
    amount: new Decimal("1500"),
    currency: "USD",
    effectiveDate: new Date("2026-01-01T00:00:00.000Z"),
  };

  it("treats numerically equal values as unchanged", () => {
    expect(
      materialChanges(posted, {
        ...posted,
        quantity: 1000n,
        pricePerShare: "1.5",
        amount: new Decimal("1500.000"),
        effectiveDate: new Date("2026-01-01T00:00:00.000Z"),
        equityPlanId: undefined,
      }),
    ).toEqual([]);
  });

  it("lists every material difference", () => {
    expect(
      materialChanges(posted, {
        ...posted,
        toStakeholderId: "sh_2",
        quantity: 999n,
        pricePerShare: "1.51",
        effectiveDate: new Date("2026-01-02T00:00:00.000Z"),
      }),
    ).toEqual([
      "toStakeholderId",
      "quantity",
      "pricePerShare",
      "effectiveDate",
    ]);
  });

  it("describes fields in plain language", () => {
    expect(describeMaterialChanges(["toStakeholderId", "quantity"])).toBe(
      "holder, quantity",
    );
  });
});
