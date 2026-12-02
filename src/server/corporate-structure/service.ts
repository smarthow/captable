import "server-only";
import { Decimal } from "@/lib/captable/decimal";
import {
  type TCompanySettings,
  companySettingsSchema,
} from "@/lib/company-settings";
import {
  CorporateStructureError,
  type CorporateStructureInput,
  type OnboardingJurisdictionInput,
  assertNoGroupCycle,
  assertOfferedByPack,
  changedFields,
  fractionToPercent,
  percentToFraction,
  shareClassSeeds,
  toSettings,
} from "@/lib/corporate-structure";
import { buildCompanyPresetFor, getPack } from "@/lib/jurisdictions";
import { authorize } from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import type { TPrismaOrTransaction } from "@/server/db";

/**
 * Settings as stored. Template columns are typed JSON (`PrismaJson` in
 * src/server/db.ts), so validated settings are written as-is.
 */
const toDb = (settings: TCompanySettings) => settings;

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

/** Fields that cannot change once the company has securities or ledger rows. */
export const LOCKED_FIELDS = [
  "jurisdictionCode",
  "entityType",
  "functionalCurrency",
] as const;

/**
 * True once the company has issued shares, any security or any ledger
 * transaction: changing jurisdiction, entity type or functional currency
 * then needs a data migration.
 */
export async function hasSecuritiesOrLedger(
  db: TPrismaOrTransaction,
  companyId: string,
): Promise<boolean> {
  const where = { companyId };
  const counts = await Promise.all([
    db.share.count({ where }),
    db.option.count({ where }),
    db.safe.count({ where }),
    db.convertibleNote.count({ where }),
    db.securityTransaction.count({ where }),
  ]);
  return counts.some((n) => n > 0);
}

/** Restricts related companies to those the viewer is an active member of. */
const asMember = (userId: string) =>
  ({
    users: { some: { userId, status: "ACTIVE", isOnboarded: true } },
  }) as const;

export async function getCorporateStructure(
  db: TPrismaOrTransaction,
  companyId: string,
  userId: string,
) {
  const [settings, company, memberships, locked] = await Promise.all([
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
    hasSecuritiesOrLedger(db, companyId),
  ]);
  const [subsidiaries, subsidiaryCount, parent] = await Promise.all([
    // Only companies the viewer belongs to are named; others are counted.
    db.company.findMany({
      where: { parentCompanyId: companyId, ...asMember(userId) },
      select: { id: true, name: true },
    }),
    db.company.count({ where: { parentCompanyId: companyId } }),
    company.parentCompanyId
      ? db.company.findFirst({
          where: { id: company.parentCompanyId, ...asMember(userId) },
          select: { id: true, name: true },
        })
      : Promise.resolve(null),
  ]);
  return {
    settings,
    /** Jurisdiction, entity type and currency are locked (see LOCKED_FIELDS). */
    locked,
    group: {
      parentCompanyId: company.parentCompanyId,
      /**
       * Current parent; `name` is null when the viewer is not a member of it
       * (the link is kept and can still be saved unchanged).
       */
      parent: company.parentCompanyId
        ? { id: company.parentCompanyId, name: parent?.name ?? null }
        : null,
      parentOwnershipPercent: fractionToPercent(company.ownershipPct),
      /** Companies the user belongs to that can be chosen as parent. */
      parentCandidates: memberships
        .map((m) => m.company)
        .filter((c) => c.id !== companyId),
      subsidiaries,
      hiddenSubsidiaryCount: Math.max(subsidiaryCount - subsidiaries.length, 0),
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

const display = (v: unknown) =>
  v === null || v === undefined || v === "" ? "none" : String(v);

export async function updateCorporateStructure(
  tx: TPrismaOrTransaction,
  companyId: string,
  input: CorporateStructureInput,
  actor: AuditActor,
) {
  assertOfferedByPack(input);
  // Same per-company advisory lock as the ledger writer
  // (src/server/transactions/service.ts, lockCompanyLedger): no issuance can
  // commit between the "has securities" check and this update.
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ledger:${companyId}`}))`;
  const before = await getCorporateStructure(tx, companyId, actor.userId);
  // "60.0" and "60" are the same ownership: normalize before diff/storage.
  const ownershipPercent =
    input.parentOwnershipPercent === null
      ? null
      : new Decimal(input.parentOwnershipPercent).toString();

  const lockedChanges = LOCKED_FIELDS.filter(
    (f) => before.settings[f] !== input[f],
  );
  if (before.locked && lockedChanges.length > 0) {
    throw new CorporateStructureError("corporateStructure.error.lockedFields", {
      fields: lockedChanges.join(", "),
    });
  }

  // Re-linking needs consent from both sides: update rights here (checked by
  // the caller) and in the new parent. An unchanged parent is not re-checked.
  const parentChanged = input.parentCompanyId !== before.group.parentCompanyId;
  if (parentChanged && input.parentCompanyId) {
    const parentAccess = await authorize(
      { type: "user", userId: actor.userId },
      "company-settings",
      "update",
      input.parentCompanyId,
      { tx },
    );
    if (!parentAccess.allowed) {
      throw new CorporateStructureError(
        "corporateStructure.error.parentForbidden",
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
      ownershipPct: percentToFraction(ownershipPercent),
    },
  });
  // Before any securities exist, seeded share classes follow the new
  // functional currency (names and par values are kept; the UI warns).
  if (
    !before.locked &&
    before.settings.functionalCurrency !== input.functionalCurrency
  ) {
    await tx.shareClass.updateMany({
      where: { companyId },
      data: { currency: input.functionalCurrency },
    });
  }

  const after = {
    ...settings,
    parentCompanyId: input.parentCompanyId,
    parentOwnershipPercent: ownershipPercent,
  };
  const beforeFlat = { ...before.settings, ...before.group };
  const changed = changedFields(beforeFlat, after);
  // Old → new values for scalar fields; templates and modules by name only.
  const detailed = changed.map((f) => {
    const a = beforeFlat[f as keyof typeof beforeFlat];
    const b = after[f as keyof typeof after];
    return typeof b === "object" && b !== null
      ? f
      : `${f}: ${display(a)} → ${display(b)}`;
  });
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
        detailed.length ? detailed.join("; ") : "no changes"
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
  assertOfferedByPack(input);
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

  // Validates the preset and narrows it to the settings contract.
  const settings = companySettingsSchema.parse(preset.settings);
  await tx.companySettings.create({
    data: { companyId, ...toDb(settings) },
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
