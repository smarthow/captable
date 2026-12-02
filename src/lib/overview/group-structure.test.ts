import { describe, expect, it } from "vitest";
import { type GroupCompanyInput, buildGroupStructure } from "./group-structure";

const company = (
  id: string,
  name: string,
  extra: Partial<GroupCompanyInput> = {},
): GroupCompanyInput => ({
  id,
  name,
  publicId: `pub-${id}`,
  ownershipPct: null,
  jurisdictionCode: null,
  functionalCurrency: null,
  ...extra,
});

describe("buildGroupStructure", () => {
  it("returns null for standalone companies", () => {
    expect(
      buildGroupStructure({
        company: { ownershipPct: null },
        parent: null,
        subsidiaries: [],
        viewerCompanyIds: new Set(),
      }),
    ).toBeNull();
  });

  it("lists subsidiaries with the stake held, sorted by name", () => {
    const group = buildGroupStructure({
      company: { ownershipPct: null },
      parent: null,
      subsidiaries: [
        company("b", "Zeta Ltda.", {
          ownershipPct: "0.6",
          jurisdictionCode: "BR",
        }),
        company("a", "Alpha Ltda.", {
          ownershipPct: "1",
          jurisdictionCode: "BR",
          functionalCurrency: "BRL",
        }),
      ],
      viewerCompanyIds: new Set(["a"]),
    });
    expect(group?.parent).toBeNull();
    expect(group?.subsidiaries.map((s) => [s.name, s.ownershipPct])).toEqual([
      ["Alpha Ltda.", "1"],
      ["Zeta Ltda.", "0.6"],
    ]);
  });

  it("uses the current company's ownershipPct for the parent's stake", () => {
    const group = buildGroupStructure({
      company: { ownershipPct: "1" },
      parent: company("p", "Parent, Inc.", { jurisdictionCode: "US-DE" }),
      subsidiaries: [],
      viewerCompanyIds: new Set(),
    });
    expect(group?.parent).toMatchObject({
      name: "Parent, Inc.",
      ownershipPct: "1",
      jurisdictionCode: "US-DE",
    });
  });

  it("only exposes links to companies the viewer belongs to", () => {
    const group = buildGroupStructure({
      company: { ownershipPct: "1" },
      parent: company("p", "Parent, Inc."),
      subsidiaries: [company("s", "Sub Ltda.")],
      viewerCompanyIds: new Set(["s"]),
    });
    expect(group?.parent?.publicId).toBeNull();
    expect(group?.subsidiaries[0]?.publicId).toBe("pub-s");
  });
});
