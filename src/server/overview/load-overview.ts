import {
  type OverviewModel,
  buildOverview,
} from "@/lib/overview/build-overview";
import {
  type GroupStructure,
  buildGroupStructure,
} from "@/lib/overview/group-structure";
import { buildCapTableViewModel } from "@/server/captable/build-view-model";
import { loadCapTableInputs } from "@/server/captable/load-inputs";
import type { TPrismaOrTransaction } from "@/server/db";

/**
 * Loads the company overview from the cap table engine (fully-diluted view,
 * as of `asOf`). Read-only; callers must have authorized `captable:read`.
 */
export const loadOverview = async ({
  db,
  companyId,
  asOf,
}: {
  db: TPrismaOrTransaction;
  companyId: string;
  asOf: string;
}): Promise<OverviewModel> => {
  const inputs = await loadCapTableInputs({
    db,
    companyId,
    asOf,
    mode: "fully-diluted",
  });
  const view = buildCapTableViewModel(inputs);

  return buildOverview({
    view,
    ledger: inputs.ledger,
    planReserved: inputs.equityPlans.reduce(
      (sum, plan) => sum + plan.reserved,
      0n,
    ),
    stakeholderCount: inputs.stakeholders.length,
  });
};

/**
 * Loads the optional group structure (parent and subsidiaries) of a company.
 * Never reads a related company unless `userId` has an active, onboarded
 * membership there (filtered in the query); a parent without access is
 * represented only by data on the current company's own row.
 */
export const loadGroupStructure = async ({
  db,
  companyId,
  userId,
}: {
  db: TPrismaOrTransaction;
  companyId: string;
  userId: string;
}): Promise<GroupStructure | null> => {
  const company = await db.company.findUnique({
    where: { id: companyId },
    select: { parentCompanyId: true, ownershipPct: true },
  });
  if (!company) return null;

  const viewerMembership = {
    where: { userId, status: "ACTIVE", isOnboarded: true },
    select: { id: true },
    take: 1,
  } as const;
  const relatedSelect = {
    id: true,
    name: true,
    publicId: true,
    ownershipPct: true,
    settings: { select: { jurisdictionCode: true, functionalCurrency: true } },
    users: viewerMembership,
  } as const;
  const asMember = { users: { some: viewerMembership.where } } as const;

  const [parent, subsidiaries] = await Promise.all([
    company.parentCompanyId
      ? db.company.findFirst({
          where: { id: company.parentCompanyId, ...asMember },
          select: relatedSelect,
        })
      : Promise.resolve(null),
    db.company.findMany({
      where: { parentCompanyId: companyId, ...asMember },
      select: relatedSelect,
    }),
  ]);

  const toRecord = (c: NonNullable<typeof parent>) => {
    const memberId = c.users[0]?.id;
    if (!memberId) return null;
    return {
      id: c.id,
      name: c.name,
      publicId: c.publicId,
      memberId,
      jurisdictionCode: c.settings?.jurisdictionCode ?? null,
      functionalCurrency: c.settings?.functionalCurrency ?? null,
      ownershipPct: c.ownershipPct?.toString() ?? null,
    };
  };

  return buildGroupStructure({
    company: {
      parentCompanyId: company.parentCompanyId,
      ownershipPct: company.ownershipPct?.toString() ?? null,
    },
    parent: parent ? toRecord(parent) : null,
    subsidiaries: subsidiaries
      .map(toRecord)
      .filter((s): s is NonNullable<typeof s> => s !== null),
  });
};
