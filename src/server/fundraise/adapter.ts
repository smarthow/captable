import "server-only";

import {
  buildCapTable,
  modelPricedRound,
  ownershipFractions,
} from "@/lib/captable";
import { toDecimal } from "@/lib/captable/decimal";
import type {
  ConversionMethod,
  ConvertibleInstrument,
  InstrumentTemplate,
} from "@/lib/captable/types";
import { instrumentTemplatesSchema } from "@/lib/company-settings";
import type { PreRoundCapitalization } from "@/lib/fundraise/pro-forma";
import { getPack } from "@/lib/jurisdictions";
import type {
  JurisdictionPack,
  PackCompanyContext,
  ProposedTransaction,
} from "@/lib/jurisdictions/types";
import type {
  PrismaTransactionalClient,
  TPrismaOrTransaction,
} from "@/server/db";
import {
  loadLedgerContext,
  packContext,
  snapshotAsOf,
} from "@/server/transactions/ledger-context";
import { postIssuance as postLedgerIssuance } from "@/server/transactions/ledger-writer";

/**
 * The only W5 module that knows Prisma model/field names of the W3 contract
 * and how engine/pack inputs are loaded. Keep contract churn here.
 */

export const engine = { modelPricedRound, ownershipFractions };

export type CompanyFundraiseSettings = {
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
    },
  });
  const pack = getPack(settings?.jurisdictionCode);
  const templates = instrumentTemplatesSchema.safeParse(
    settings?.instrumentTemplates ?? [],
  );
  return {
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

/**
 * Company snapshot for the jurisdiction pack as of a date, from the shared
 * ledger context (also used by the ledger writer and compliance): engine
 * positions with stored FX, per-class usage, pool, and the pack facts as of
 * the date (charter, 409A history, restricted grants, offerings,
 * convertibles). Without a settings row the charter is unknown (`undefined`)
 * and packs ask the user to confirm it.
 */
export async function loadPackContext(
  db: TPrismaOrTransaction,
  companyId: string,
  asOf: Date,
): Promise<PackCompanyContext> {
  const ctx = await loadLedgerContext(db, companyId);
  return packContext(ctx, snapshotAsOf(ctx, asOf));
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
  const [ledger, convertibles, stakeholders] = await Promise.all([
    loadLedgerContext(db, companyId),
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
  const table = buildCapTable(snapshotAsOf(ledger, asOf), {
    view: "FULLY_DILUTED",
  });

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
 * Writes one ISSUANCE through the shared ledger writer (W7), the only code
 * that writes ledger rows: it creates the Share and the POSTED ledger entry
 * linked to the round and investment, allocates a certificate number that is
 * unique across the company (skipping numbers already used by any class or
 * legacy share), re-checks the ledger, authorized shares and pack rules, and
 * audits the entry. Must run inside the caller's
 * transaction; throws `LedgerWriteError` so the round rolls back.
 */
export function postIssuance(
  tx: PrismaTransactionalClient,
  args: {
    companyId: string;
    actor: { userId: string; requestIp: string; userAgent: string };
    proposal: ProposedTransaction & {
      toStakeholderId: string;
      shareClassId: string;
    };
    investmentId: string;
    boardApprovalDate: Date | null;
  },
) {
  const { proposal: p } = args;
  return postLedgerIssuance(tx, {
    companyId: args.companyId,
    actorUserId: args.actor.userId,
    requestIp: args.actor.requestIp,
    userAgent: args.actor.userAgent,
    via: "fundraise",
    stakeholderId: p.toStakeholderId,
    shareClassId: p.shareClassId,
    quantity: p.quantity,
    pricePerShare: p.pricePerShare ?? null,
    amount: p.amount ?? null,
    currency: p.currency,
    effectiveDate: p.effectiveDate,
    boardApprovalDate: args.boardApprovalDate,
    fundingRoundId: p.fundingRoundId ?? null,
    investmentId: args.investmentId,
  });
}
