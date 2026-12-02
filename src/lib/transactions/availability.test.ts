import { describe, expect, it } from "vitest";
import { unvestedOutstanding } from "./availability";

describe("unvestedOutstanding", () => {
  it("consumes unvested units first on removals", () => {
    expect(
      unvestedOutstanding({
        originalQuantity: 100n,
        vested: 50n,
        removed: 50n,
        outstanding: 50n,
      }),
    ).toBe(0n);
    expect(
      unvestedOutstanding({
        originalQuantity: 100n,
        vested: 50n,
        removed: 20n,
        outstanding: 80n,
      }),
    ).toBe(30n);
  });

  it("is capped by what is still outstanding", () => {
    // 20 vested units exercised: 80 left, 50 of them unvested.
    expect(
      unvestedOutstanding({
        originalQuantity: 100n,
        vested: 50n,
        removed: 0n,
        outstanding: 80n,
      }),
    ).toBe(50n);
    expect(
      unvestedOutstanding({
        originalQuantity: 100n,
        vested: 10n,
        removed: 0n,
        outstanding: 30n,
      }),
    ).toBe(30n);
  });
});
