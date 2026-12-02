import { describe, expect, it } from "vitest";
import { buildGroupStructure } from "./group-structure";

const related = (
  id: string,
  name: string,
  extra: { ownershipPct?: string | null; jurisdictionCode?: string } = {},
) => ({
  id,
  name,
  publicId: `pub-${id}`,
  memberId: `member-${id}`,
  jurisdictionCode: extra.jurisdictionCode ?? null,
  functionalCurrency: null,
  ownershipPct: extra.ownershipPct ?? null,
});

describe("buildGroupStructure", () => {
  it("returns null for standalone companies", () => {
    expect(
      buildGroupStructure({
        company: { parentCompanyId: null, ownershipPct: null },
        parent: null,
        subsidiaries: [],
      }),
    ).toBeNull();
  });

  it("lists visible subsidiaries with the stake held, sorted by name", () => {
    const group = buildGroupStructure({
      company: { parentCompanyId: null, ownershipPct: null },
      parent: null,
      subsidiaries: [
        related("b", "Zeta Ltda.", { ownershipPct: "0.6" }),
        related("a", "Alpha Ltda.", { ownershipPct: "1" }),
      ],
    });
    expect(group?.parent).toBeNull();
    expect(
      group?.subsidiaries.map((s) => [s.name, s.ownershipPct, s.memberId]),
    ).toEqual([
      ["Alpha Ltda.", "1", "member-a"],
      ["Zeta Ltda.", "0.6", "member-b"],
    ]);
  });

  it("shows a parent the viewer belongs to, with the stake from this company's row", () => {
    const group = buildGroupStructure({
      company: { parentCompanyId: "p", ownershipPct: "1" },
      parent: related("p", "Parent, Inc.", { jurisdictionCode: "US-DE" }),
      subsidiaries: [],
    });
    expect(group?.parent).toMatchObject({
      access: "member",
      name: "Parent, Inc.",
      memberId: "member-p",
      ownershipPct: "1",
      jurisdictionCode: "US-DE",
    });
  });

  it("hides every detail of a parent the viewer cannot access", () => {
    const group = buildGroupStructure({
      company: { parentCompanyId: "p", ownershipPct: "1" },
      parent: null,
      subsidiaries: [],
    });
    expect(group?.parent).toEqual({ access: "restricted", ownershipPct: "1" });
  });

  it("ignores a parent record that does not match this company's link", () => {
    const group = buildGroupStructure({
      company: { parentCompanyId: "p", ownershipPct: null },
      parent: related("other", "Someone Else, Inc."),
      subsidiaries: [],
    });
    expect(group?.parent).toEqual({ access: "restricted", ownershipPct: null });
  });
});
