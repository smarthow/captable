/**
 * Optional group structure (holding / subsidiaries) for the overview.
 * Companies without a parent and without subsidiaries get `null`, so they
 * never see any group UI.
 */
export type GroupCompanyInput = {
  id: string;
  name: string;
  publicId: string;
  /** Parent's ownership of this company, as a fraction (Company.ownershipPct). */
  ownershipPct: string | null;
  jurisdictionCode: string | null;
  functionalCurrency: string | null;
};

export type GroupCompanyRef = {
  id: string;
  name: string;
  /** Present only when the viewer is an active member of that company. */
  publicId: string | null;
  /** Fraction owned by the parent in the relationship, when recorded. */
  ownershipPct: string | null;
  jurisdictionCode: string | null;
  functionalCurrency: string | null;
};

export type GroupStructure = {
  /** The company that owns the current one, with its stake in it. */
  parent: GroupCompanyRef | null;
  /** Companies owned by the current one, each with the stake held. */
  subsidiaries: GroupCompanyRef[];
};

export const buildGroupStructure = ({
  company,
  parent,
  subsidiaries,
  viewerCompanyIds,
}: {
  company: Pick<GroupCompanyInput, "ownershipPct">;
  parent: GroupCompanyInput | null;
  subsidiaries: readonly GroupCompanyInput[];
  /** Companies where the viewer has an active membership. */
  viewerCompanyIds: ReadonlySet<string>;
}): GroupStructure | null => {
  if (!parent && subsidiaries.length === 0) return null;

  const ref = (
    c: GroupCompanyInput,
    ownershipPct: string | null,
  ): GroupCompanyRef => ({
    id: c.id,
    name: c.name,
    publicId: viewerCompanyIds.has(c.id) ? c.publicId : null,
    ownershipPct,
    jurisdictionCode: c.jurisdictionCode,
    functionalCurrency: c.functionalCurrency,
  });

  return {
    // The parent's stake in *this* company lives on this company's row.
    parent: parent ? ref(parent, company.ownershipPct) : null,
    subsidiaries: [...subsidiaries]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((s) => ref(s, s.ownershipPct)),
  };
};
