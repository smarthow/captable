import "server-only";

import {
  buildCapTable,
  modelPricedRound,
  ownershipFractions,
  positionsAsOf,
} from "@/lib/captable";
import { toDecimal } from "@/lib/captable/decimal";
import { ledgerEntryFromPrisma } from "@/lib/captable/from-prisma";
import type {
  ConversionMethod,
  ConvertibleInstrument,
  InstrumentTemplate,
  PositionsSnapshot,
} from "@/lib/captable/types";
import { instrumentTemplatesSchema } from "@/lib/company-settings";
import type { PreRoundCapitalization } from "@/lib/fundraise/pro-forma";
import { getPack } from "@/lib/jurisdictions";
import type {
  JurisdictionPack,
  PackCompanyContext,
  ProposedTransaction,
} from "@/lib/jurisdictions/types";
import type { TPrismaOrTransaction } from "@/server/db";

/**
 * The only W5 module that knows Prisma model/field names of the W3 contract
 * and how engine/pack inputs are loaded. Keep contract churn here.
 */

export const engine = { modelPricedRound, ownershipFractions };

export type CompanyFundraiseSettings = {
  /** False when the company has no CompanySettings row (pack defaults apply). */
  configured: boolean;
  charterAmendedAndRestated: boolean;
  charterEffectiveDate: Date | null;
  jurisdictionCode: string;
  entityType: string;
  functionalCurrency: string;
  locale: string;
  instrumentTemplates: readonly InstrumentTemplate[];
  pack: JurisdictionPack;
};

export async function loadSettings(
  db: TPrismaOrTransaction,
  companyId: string,
): Promise<CompanyFundraiseSettings> {
  const settings = await db.companySettings.findUnique({
    where: { companyId },
    select: {
      jurisdictionCode: true,
      entityType: true,
      functionalCurrency: true,
      locale: true,
      instrumentTemplates: true,
      charterAmendedAndRestated: true,
      charterEffectiveDate: true,
    },
  });
  const pack = getPack(settings?.jurisdictionCode);
  const templates = instrumentTemplatesSchema.safeParse(
    settings?.instrumentTemplates ?? [],
  );
  return {
    configured: settings !== null,
    charterAmendedAndRestated: settings?.charterAmendedAndRestated ?? false,
    charterEffectiveDate: settings?.charterEffectiveDate ?? null,
    jurisdictionCode: pack.code,
    entityType: settings?.entityType ?? pack.defaults.entityType,
    functionalCurrency:
      settings?.functionalCurrency ?? pack.defaults.functionalCurrency,
    locale: settings?.locale ?? pack.defaults.locale,
    // Empty template list ⇒ the pack defaults (contract §2).
    instrumentTemplates:
      templates.success && templates.data.length
        ? templates.data
        : pack.defaults.instrumentTemplates,
    pack,
  };
}

async function loadSnapshot(
  db: TPrismaOrTransaction,
  companyId: string,
  asOf: Date,
): Promise<PositionsSnapshot> {
  const [ledger, plans] = await Promise.all([
    db.securityTransaction.findMany({
      where: { companyId, status: "POSTED", effectiveDate: { lte: asOf } },
      orderBy: [{ effectiveDate: "asc" }, { sequence: "asc" }],
    }),
    db.equityPlan.findMany({
      where: { companyId },
      select: { id: true, shareClassId: true, initialSharesReserved: true },
    }),
  ]);
  return positionsAsOf(ledger.map(ledgerEntryFromPrisma), asOf, {
    equityPlans: plans.map((p) => ({
      id: p.id,
      shareClassId: p.shareClassId,
      reserved: p.initialSharesReserved,
    })),
  });
}

export async function loadPackContext(
  db: TPrismaOrTransaction,
  companyId: string,
  settings: CompanyFundraiseSettings,
  asOf: Date,
): Promise<PackCompanyContext> {
  const [snapshot, classes, valuation, safes, notes] = await Promise.all([
    loadSnapshot(db, companyId, asOf),
    db.shareClass.findMany({
      where: { companyId },
      select: {
        id: true,
        name: true,
        classType: true,
        initialSharesAuthorized: true,
        parValue: true,
        authorizedInCharter: true,
      },
    }),
    db.valuation.findFirst({
      where: { companyId, effectiveDate: { lte: asOf } },
      orderBy: { effectiveDate: "desc" },
    }),
    db.safe.findMany({ where: { companyId, status: "ACTIVE" } }),
    db.convertibleNote.findMany({
      where: { companyId, status: "ACTIVE", settledAt: null },
    }),
  ]);

  const issued = new Map<string, bigint>();
  for (const p of snapshot.positions) {
    if (p.kind !== "SHARE" || !p.shareClassId) continue;
    issued.set(p.shareClassId, (issued.get(p.shareClassId) ?? 0n) + p.quantity);
  }
  const reserved = new Map<string, bigint>();
  let poolReserved = 0n;
  for (const pool of snapshot.pools) {
    const r = pool.granted + pool.available;
    reserved.set(
      pool.shareClassId,
      (reserved.get(pool.shareClassId) ?? 0n) + r,
    );
    poolReserved += pool.reserved;
  }

  return {
    asOf,
    companyId,
    jurisdictionCode: settings.jurisdictionCode,
    entityType: settings.entityType,
    functionalCurrency: settings.functionalCurrency,
    poolReserved,
    charter: buildCharter(settings, classes),
    convertibles: [
      ...safes.map((s) => ({
        id: s.id,
        stakeholderId: s.stakeholderId,
        kind: "SAFE" as const,
        templateCode: s.instrumentTemplateCode,
        principal: toDecimal(s.capital),
        currency: s.currency,
        issueDate: s.issueDate,
      })),
      ...notes.map((n) => ({
        id: n.id,
        stakeholderId: n.stakeholderId,
        kind: "CONVERTIBLE_NOTE" as const,
        templateCode: n.instrumentTemplateCode,
        principal: toDecimal(n.capital),
        currency: n.currency,
        issueDate: n.issueDate,
        maturityDate: n.maturityDate,
      })),
    ],
    shareClasses: classes.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.classType,
      authorizedShares: c.initialSharesAuthorized,
      issued: issued.get(c.id) ?? 0n,
      reserved: reserved.get(c.id) ?? 0n,
      parValue: toDecimal(c.parValue),
    })),
    latestValuation: valuation
      ? {
          id: valuation.id,
          type: valuation.type,
          effectiveDate: valuation.effectiveDate,
          expiresAt: valuation.expiresAt,
          fmvPerShare: toDecimal(valuation.fmvPerShare),
        }
      : null,
  };
}

/**
 * Charter facts for pack rules (e.g. US-DE: issuing a class the charter does
 * not authorize needs an amended & restated charter). Without a settings row
 * the facts are unknown, so `undefined` is passed and packs fall back to
 * asking the user to confirm.
 */
export function buildCharter(
  settings: Pick<
    CompanyFundraiseSettings,
    "configured" | "charterAmendedAndRestated" | "charterEffectiveDate"
  >,
  classes: ReadonlyArray<{ id: string; authorizedInCharter: boolean }>,
): PackCompanyContext["charter"] {
  if (!settings.configured) return undefined;
  return {
    amendedAndRestated: settings.charterAmendedAndRestated,
    effectiveDate: settings.charterEffectiveDate,
    authorizedClassIds: classes
      .filter((c) => c.authorizedInCharter)
      .map((c) => c.id),
  };
}

function safeMethod(
  safe: { type: "PRE_MONEY" | "POST_MONEY"; mfn: boolean },
  template: InstrumentTemplate | undefined,
): ConversionMethod {
  if (template) return template.method;
  if (safe.mfn) return "MFN_SAFE";
  return safe.type === "PRE_MONEY" ? "PRE_MONEY_SAFE" : "POST_MONEY_SAFE";
}

/**
 * Outstanding SAFEs and convertible notes in the functional currency, mapped
 * to engine instruments. The conversion method comes from the company's
 * instrument template when set. Instruments in another currency are skipped and
 * reported as an assumption.
 */
async function loadConvertibles(
  db: TPrismaOrTransaction,
  companyId: string,
  settings: CompanyFundraiseSettings,
): Promise<{ instruments: ConvertibleInstrument[]; assumptions: string[] }> {
  const currency = settings.functionalCurrency;
  const templates = new Map(
    settings.instrumentTemplates.map((t) => [t.code, t]),
  );
  const [safes, notes] = await Promise.all([
    db.safe.findMany({ where: { companyId, status: "ACTIVE" } }),
    db.convertibleNote.findMany({
      where: { companyId, status: "ACTIVE", settledAt: null },
    }),
  ]);

  const instruments: ConvertibleInstrument[] = [];
  let skipped = 0;
  let notesWithInterest = 0;

  for (const s of safes) {
    if (s.currency !== currency) {
      skipped++;
      continue;
    }
    instruments.push({
      id: s.id,
      stakeholderId: s.stakeholderId,
      method: safeMethod(
        s,
        s.instrumentTemplateCode
          ? templates.get(s.instrumentTemplateCode)
          : undefined,
      ),
      principal: toDecimal(s.capital),
      currency: s.currency,
      issueDate: s.issueDate,
      valuationCap: s.valuationCap ? toDecimal(s.valuationCap) : null,
      discountRate: s.discountRate ? toDecimal(s.discountRate) : null,
    });
  }

  for (const n of notes) {
    if (n.currency !== currency) {
      skipped++;
      continue;
    }
    if (n.interestRate && !toDecimal(n.interestRate).isZero()) {
      notesWithInterest++;
    }
    const template = n.instrumentTemplateCode
      ? templates.get(n.instrumentTemplateCode)
      : undefined;
    instruments.push({
      id: n.id,
      stakeholderId: n.stakeholderId,
      method: template?.method ?? "CONVERTIBLE_NOTE",
      principal: toDecimal(n.capital),
      currency: n.currency,
      issueDate: n.issueDate,
      maturityDate: n.maturityDate,
      valuationCap: n.conversionCap ? toDecimal(n.conversionCap) : null,
      discountRate: n.discountRate ? toDecimal(n.discountRate) : null,
      // TODO(W6): pass accruedInterest from src/lib/captable/interest.ts.
      accruedInterest: null,
    });
  }

  const assumptions: string[] = [];
  if (skipped) {
    assumptions.push(
      `${skipped} convertible(s) in a currency other than ${currency} are excluded from the conversion.`,
    );
  }
  if (notesWithInterest) {
    assumptions.push(
      `${notesWithInterest} convertible note(s) convert on principal only; accrued interest is not yet included.`,
    );
  }
  return { instruments, assumptions };
}

export async function loadPreRoundCapitalization(
  db: TPrismaOrTransaction,
  companyId: string,
  settings: CompanyFundraiseSettings,
  asOf: Date,
): Promise<PreRoundCapitalization & { assumptions: string[] }> {
  const [snapshot, convertibles, stakeholders] = await Promise.all([
    loadSnapshot(db, companyId, asOf),
    loadConvertibles(db, companyId, settings),
    db.stakeholder.findMany({
      where: { companyId },
      select: { id: true, name: true, institutionName: true },
    }),
  ]);

  const names = Object.fromEntries(
    stakeholders.map((s) => [s.id, s.institutionName ?? s.name]),
  );
  // FD without convertibles: issued shares + outstanding options/warrants.
  const table = buildCapTable(snapshot, { view: "FULLY_DILUTED" });

  return {
    asOf,
    currency: settings.functionalCurrency,
    holders: table.rows
      .map((r) => ({
        stakeholderId: r.stakeholderId,
        label: names[r.stakeholderId] ?? r.stakeholderId,
        shares: r.total - r.convertiblesAsConverted,
      }))
      .filter((h) => h.shares > 0n),
    availablePool: table.availablePool,
    convertibles: convertibles.instruments,
    stakeholderNames: names,
    assumptions: convertibles.assumptions,
  };
}

/**
 * Writes one ISSUANCE: a Share with the next certificate number of its class
 * and the POSTED ledger entry linked to the round and investment. Must run
 * inside the caller's transaction.
 * TODO(W7): switch to the shared ledger issuance helper if one lands.
 */
export async function postIssuance(
  tx: TPrismaOrTransaction,
  args: {
    companyId: string;
    memberId: string;
    proposal: ProposedTransaction & {
      toStakeholderId: string;
      shareClassId: string;
    };
    investmentId: string;
    boardApprovalDate: Date | null;
  },
) {
  const { proposal: p } = args;

  // Atomic increment: concurrent issuances in the same class never collide.
  const shareClass = await tx.shareClass.update({
    where: { id: p.shareClassId },
    data: { nextCertificateNumber: { increment: 1 } },
    select: {
      prefix: true,
      certificatePrefix: true,
      nextCertificateNumber: true,
    },
  });
  const certificateNumber = `${
    shareClass.certificatePrefix ?? shareClass.prefix
  }-${shareClass.nextCertificateNumber - 1}`;

  const share = await tx.share.create({
    data: {
      status: "ACTIVE",
      certificateId: certificateNumber,
      quantity: p.quantity,
      pricePerShare: p.pricePerShare?.toFixed() ?? null,
      capitalContribution: p.amount?.toFixed() ?? null,
      currency: p.currency,
      issueDate: p.effectiveDate,
      boardApprovalDate: args.boardApprovalDate ?? p.effectiveDate,
      stakeholderId: p.toStakeholderId,
      shareClassId: p.shareClassId,
      companyId: args.companyId,
    },
    select: { id: true },
  });

  const entry = await tx.securityTransaction.create({
    data: {
      type: "ISSUANCE",
      kind: "SHARE",
      status: "POSTED",
      effectiveDate: p.effectiveDate,
      quantity: p.quantity,
      pricePerShare: p.pricePerShare?.toFixed() ?? null,
      amount: p.amount?.toFixed() ?? null,
      currency: p.currency,
      companyId: args.companyId,
      toStakeholderId: p.toStakeholderId,
      shareClassId: p.shareClassId,
      shareId: share.id,
      investmentId: args.investmentId,
      fundingRoundId: p.fundingRoundId ?? null,
      certificateNumber,
      boardApprovalDate: args.boardApprovalDate,
      createdById: args.memberId,
    },
    select: { id: true },
  });

  return { shareId: share.id, transactionId: entry.id, certificateNumber };
}
