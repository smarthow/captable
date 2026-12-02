import { describe, expect, it } from "vitest";
import { ledgerActionForTransition } from "./convertible-ledger";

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
