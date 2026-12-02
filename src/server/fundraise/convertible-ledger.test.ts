import { describe, expect, it } from "vitest";
import {
  isPostedToLedger,
  ledgerActionForTransition,
  ledgerLockedChanges,
} from "./convertible-ledger";

describe("ledgerActionForTransition", () => {
  it("issues on first activation", () => {
    expect(ledgerActionForTransition("DRAFT", "ACTIVE")).toBe("ISSUE");
    expect(ledgerActionForTransition("PENDING", "ACTIVE")).toBe("ISSUE");
  });

  it("closes an issued note on repayment or cancellation", () => {
    expect(ledgerActionForTransition("ACTIVE", "REPAID")).toBe("CLOSE");
    expect(ledgerActionForTransition("ACTIVE", "CANCELLED")).toBe("CLOSE");
    expect(ledgerActionForTransition("EXPIRED", "REPAID")).toBe("CLOSE");
  });

  it("does nothing for never-issued cancellations or maturity changes", () => {
    expect(ledgerActionForTransition("DRAFT", "CANCELLED")).toBeNull();
    expect(ledgerActionForTransition("PENDING", "CANCELLED")).toBeNull();
    expect(ledgerActionForTransition("ACTIVE", "EXPIRED")).toBeNull();
    expect(ledgerActionForTransition("EXPIRED", "ACTIVE")).toBeNull();
  });
});

describe("ledgerLockedChanges", () => {
  const current = {
    stakeholderId: "sh_a",
    capital: "250000.000000000000000000",
    currency: "USD",
    issueDate: new Date("2025-01-20T00:00:00Z"),
  };

  it("rejects changing holder, principal, currency or issue date once posted", () => {
    for (const status of ["ACTIVE", "EXPIRED"] as const) {
      expect(
        ledgerLockedChanges(status, current, {
          stakeholderId: "sh_b",
          capital: "300000",
          currency: "EUR",
          issueDate: new Date("2025-02-01T00:00:00Z"),
        }),
      ).toEqual(["stakeholderId", "capital", "currency", "issueDate"]);
    }
  });

  it("flags a holder change alone (repay/convert would target an unknown position)", () => {
    expect(
      ledgerLockedChanges("ACTIVE", current, {
        ...current,
        stakeholderId: "sh_b",
      }),
    ).toEqual(["stakeholderId"]);
  });

  it("treats equal values in another representation as unchanged", () => {
    expect(
      ledgerLockedChanges("ACTIVE", current, {
        ...current,
        capital: "250000",
        issueDate: new Date("2025-01-20T15:30:00Z"),
      }),
    ).toEqual([]);
  });

  it("allows any edit before the note is posted", () => {
    for (const status of ["DRAFT", "PENDING"] as const) {
      expect(
        ledgerLockedChanges(status, current, {
          stakeholderId: "sh_b",
          capital: "1",
          currency: "BRL",
          issueDate: new Date("2024-01-01T00:00:00Z"),
        }),
      ).toEqual([]);
    }
  });

  it("knows which statuses are posted", () => {
    expect(isPostedToLedger("ACTIVE")).toBe(true);
    expect(isPostedToLedger("EXPIRED")).toBe(true);
    expect(isPostedToLedger("DRAFT")).toBe(false);
    expect(isPostedToLedger("CONVERTED")).toBe(false);
  });
});
