/**
 * Optional group structure (holding / subsidiaries) for the overview.
 *
 * Tenant isolation: details of a related company (name, jurisdiction,
 * currency, stake stored on its row) are only shown when the viewer is an
 * active member of that company. A parent the viewer cannot access is shown
 * only through data stored on the *current* company's row (its
 * `ownershipPct`); subsidiaries the viewer cannot access are omitted.
 * Companies without any visible relation get `null` and see no group UI.
 */
export type GroupCompany = {
  id: string;
  name: string;
  publicId: string;
  /** The viewer's membership in that company (used to switch to it). */
  memberId: string;
  jurisdictionCode: string | null;
  functionalCurrency: string | null;
  /** Fraction held by the parent in the relationship, when recorded. */
  ownershipPct: string | null;
};

export type GroupParent =
  | ({ access: "member" } & GroupCompany)
  | {
      access: "restricted";
      /** Parent's stake in the current company (current company's row). */
      ownershipPct: string | null;
    };

export type GroupStructure = {
  parent: GroupParent | null;
  subsidiaries: GroupCompany[];
};

export type GroupCompanyRecord = Omit<
  GroupCompany,
  "memberId" | "ownershipPct"
>;

export const buildGroupStructure = ({
  company,
  parent,
  subsidiaries,
}: {
  /** The current company's own row. */
  company: { parentCompanyId: string | null; ownershipPct: string | null };
  /** Parent details, present only when the viewer is a member there. */
  parent: (GroupCompanyRecord & { memberId: string }) | null;
  /** Subsidiaries where the viewer is a member (others must not be loaded). */
  subsidiaries: ReadonlyArray<
    GroupCompanyRecord & { memberId: string; ownershipPct: string | null }
  >;
}): GroupStructure | null => {
  const parentView: GroupParent | null = !company.parentCompanyId
    ? null
    : parent && parent.id === company.parentCompanyId
      ? { access: "member", ...parent, ownershipPct: company.ownershipPct }
      : { access: "restricted", ownershipPct: company.ownershipPct };

  const visibleSubsidiaries = [...subsidiaries].sort((a, b) =>
    a.name.localeCompare(b.name),
  );

  if (!parentView && visibleSubsidiaries.length === 0) return null;
  return { parent: parentView, subsidiaries: visibleSubsidiaries };
};
