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
 * Returns null for standalone companies. Links are only exposed for companies
 * where `userId` has an active, onboarded membership.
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
  const companySelect = {
    id: true,
    name: true,
    publicId: true,
    ownershipPct: true,
    settings: { select: { jurisdictionCode: true, functionalCurrency: true } },
  } as const;

  const company = await db.company.findUnique({
    where: { id: companyId },
    select: { parentCompanyId: true, ownershipPct: true },
  });
  if (!company) return null;

  const [parent, subsidiaries] = await Promise.all([
    company.parentCompanyId
      ? db.company.findUnique({
          where: { id: company.parentCompanyId },
          select: companySelect,
        })
      : Promise.resolve(null),
    db.company.findMany({
      where: { parentCompanyId: companyId },
      select: companySelect,
    }),
  ]);
  if (!parent && subsidiaries.length === 0) return null;

  const related = [parent, ...subsidiaries].filter(
    (c): c is NonNullable<typeof c> => c !== null,
  );
  const memberships = await db.member.findMany({
    where: {
      userId,
      status: "ACTIVE",
      isOnboarded: true,
      companyId: { in: related.map((c) => c.id) },
    },
    select: { companyId: true },
  });

  const toInput = (c: (typeof related)[number]) => ({
    id: c.id,
    name: c.name,
    publicId: c.publicId,
    ownershipPct: c.ownershipPct?.toString() ?? null,
    jurisdictionCode: c.settings?.jurisdictionCode ?? null,
    functionalCurrency: c.settings?.functionalCurrency ?? null,
  });

  return buildGroupStructure({
    company: { ownershipPct: company.ownershipPct?.toString() ?? null },
    parent: parent ? toInput(parent) : null,
    subsidiaries: subsidiaries.map(toInput),
    viewerCompanyIds: new Set(memberships.map((m) => m.companyId)),
  });
};
