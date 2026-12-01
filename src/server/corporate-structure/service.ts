import "server-only";
import {
  type TCompanySettings,
  companySettingsSchema,
} from "@/lib/company-settings";
import {
  type CorporateStructureInput,
  GroupStructureError,
  type OnboardingJurisdictionInput,
  assertNoGroupCycle,
  changedFields,
  fractionToPercent,
  percentToFraction,
  shareClassSeeds,
  toSettings,
} from "@/lib/corporate-structure";
import { buildCompanyPresetFor, getPack } from "@/lib/jurisdictions";
import { Audit } from "@/server/audit";
import type { TPrismaOrTransaction } from "@/server/db";
import type { Prisma } from "@prisma/client";

/** Settings in Prisma's JSON input shape (templates are plain JSON data). */
const toDb = (settings: TCompanySettings) => ({
  ...settings,
  vestingTemplates:
    settings.vestingTemplates as unknown as Prisma.InputJsonValue,
  instrumentTemplates:
    settings.instrumentTemplates as unknown as Prisma.InputJsonValue,
});

export interface AuditActor {
  userId: string;
  userName: string | null;
  requestIp: string;
  userAgent: string;
}

/** Stored settings, or the pack defaults when the company has none yet. */
export async function readSettings(
  db: TPrismaOrTransaction,
  companyId: string,
): Promise<TCompanySettings> {
  const row = await db.companySettings.findUnique({ where: { companyId } });
  const pack = getPack(row?.jurisdictionCode);
  const defaults = pack.defaults;
  const parsed = companySettingsSchema.safeParse({
    jurisdictionCode: row?.jurisdictionCode ?? pack.code,
    entityType: row?.entityType ?? defaults.entityType,
    functionalCurrency: row?.functionalCurrency ?? defaults.functionalCurrency,
    locale: row?.locale ?? defaults.locale,
    enabledModules: row?.enabledModules ?? [
      "captable",
      "securities",
      "fundraise",
      "transactions",
      "reports",
    ],
    vestingTemplates: row?.vestingTemplates,
    instrumentTemplates: row?.instrumentTemplates,
  });
  if (parsed.success) {
    // Empty template arrays mean "use the pack defaults" (contract §2).
    return {
      ...parsed.data,
      vestingTemplates: parsed.data.vestingTemplates.length
        ? parsed.data.vestingTemplates
        : [...defaults.vestingTemplates],
      instrumentTemplates: parsed.data.instrumentTemplates.length
        ? parsed.data.instrumentTemplates
        : [...defaults.instrumentTemplates],
    };
  }
  return {
    jurisdictionCode: pack.code,
    entityType: row?.entityType ?? defaults.entityType,
    functionalCurrency: row?.functionalCurrency ?? defaults.functionalCurrency,
    locale: row?.locale ?? defaults.locale,
    enabledModules: [
      "captable",
      "securities",
      "fundraise",
      "transactions",
      "reports",
    ],
    vestingTemplates: [...defaults.vestingTemplates],
    instrumentTemplates: [...defaults.instrumentTemplates],
  };
}

export async function getCorporateStructure(
  db: TPrismaOrTransaction,
  companyId: string,
  userId: string,
) {
  const [settings, company, memberships] = await Promise.all([
    readSettings(db, companyId),
    db.company.findUniqueOrThrow({
      where: { id: companyId },
      select: {
        id: true,
        name: true,
        parentCompanyId: true,
        ownershipPct: true,
      },
    }),
    db.member.findMany({
      where: { userId, status: "ACTIVE", isOnboarded: true },
      select: { company: { select: { id: true, name: true } } },
    }),
  ]);
  const subsidiaries = await db.company.findMany({
    where: { parentCompanyId: companyId },
    select: { id: true, name: true },
  });
  return {
    settings,
    group: {
      parentCompanyId: company.parentCompanyId,
      parentOwnershipPercent: fractionToPercent(company.ownershipPct),
      /** Companies the user belongs to that can be chosen as parent. */
      parentCandidates: memberships
        .map((m) => m.company)
        .filter((c) => c.id !== companyId),
      subsidiaries,
    },
  };
}

/** Parent links of every company reachable from `startId` (for cycle checks). */
async function ancestry(
  db: TPrismaOrTransaction,
  startId: string,
): Promise<Map<string, string | null>> {
  const map = new Map<string, string | null>();
  let current: string | null = startId;
  while (current && !map.has(current) && map.size < 64) {
    const row: { parentCompanyId: string | null } | null =
      await db.company.findUnique({
        where: { id: current },
        select: { parentCompanyId: true },
      });
    map.set(current, row?.parentCompanyId ?? null);
    current = row?.parentCompanyId ?? null;
  }
  return map;
}

export async function updateCorporateStructure(
  tx: TPrismaOrTransaction,
  companyId: string,
  input: CorporateStructureInput,
  actor: AuditActor,
) {
  const before = await getCorporateStructure(tx, companyId, actor.userId);

  if (input.parentCompanyId) {
    const isMember = before.group.parentCandidates.some(
      (c) => c.id === input.parentCompanyId,
    );
    // Only allow linking to companies the user is an active member of, so a
    // company cannot be attached to an arbitrary tenant.
    if (!isMember) {
      throw new GroupStructureError(
        "You can only choose a parent company you are a member of.",
      );
    }
    assertNoGroupCycle(
      companyId,
      input.parentCompanyId,
      await ancestry(tx, input.parentCompanyId),
    );
  }

  const settings = toSettings(input);
  await tx.companySettings.upsert({
    where: { companyId },
    create: { companyId, ...toDb(settings) },
    update: toDb(settings),
  });
  await tx.company.update({
    where: { id: companyId },
    data: {
      parentCompanyId: input.parentCompanyId,
      ownershipPct: percentToFraction(input.parentOwnershipPercent),
    },
  });

  const changed = changedFields(
    { ...before.settings, ...before.group },
    {
      ...settings,
      parentCompanyId: input.parentCompanyId,
      parentOwnershipPercent: input.parentOwnershipPercent,
    },
  );
  await Audit.create(
    {
      action: "companySettings.updated",
      companyId,
      actor: { type: "user", id: actor.userId },
      context: { requestIp: actor.requestIp, userAgent: actor.userAgent },
      target: [{ type: "company", id: companyId }],
      summary: `${
        actor.userName ?? "A user"
      } updated the corporate structure (${
        changed.length ? changed.join(", ") : "no changes"
      })`,
    },
    tx,
  );
  return { changed };
}

/**
 * Applies the jurisdiction preset to a newly created company: settings and
 * default share classes. Must run inside the onboarding transaction.
 */
export async function applyOnboardingPreset(
  tx: TPrismaOrTransaction,
  companyId: string,
  input: OnboardingJurisdictionInput,
  opts: { incorporationDate: Date; actor: AuditActor },
) {
  const preset = buildCompanyPresetFor(
    input.jurisdictionCode,
    input.entityType,
    {
      functionalCurrency: input.functionalCurrency,
      locale: input.locale,
    },
  );
  const seeds = shareClassSeeds(preset, {
    authorizedShares: input.authorizedShares,
    approvalDate: opts.incorporationDate,
  });

  await tx.companySettings.create({
    data: { companyId, ...toDb(preset.settings) },
  });
  await tx.shareClass.createMany({
    data: seeds.map((s) => ({ ...s, companyId })),
  });

  await Audit.create(
    {
      action: "companySettings.updated",
      companyId,
      actor: { type: "user", id: opts.actor.userId },
      context: {
        requestIp: opts.actor.requestIp,
        userAgent: opts.actor.userAgent,
      },
      target: [{ type: "company", id: companyId }],
      summary: `${opts.actor.userName ?? "A user"} configured ${
        preset.settings.jurisdictionCode
      } / ${preset.settings.entityType} with ${seeds.length} share class(es)`,
    },
    tx,
  );
}
