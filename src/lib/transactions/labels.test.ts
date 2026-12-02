import { describe, expect, it } from "vitest";
import { describeEntry } from "./labels";

describe("labels", () => {
  it("marks reversals", () => {
    expect(describeEntry({ type: "TRANSFER", reversalOfId: null })).toBe(
      "Transfer",
    );
    expect(describeEntry({ type: "RETURN_TO_POOL", reversalOfId: "tx" })).toBe(
      "Reversal of return to pool",
    );
  });
});
