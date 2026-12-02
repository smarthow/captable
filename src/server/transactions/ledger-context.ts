import "server-only";

import {
  type EquityPlanInput,
  type LedgerEntry,
  LedgerIntegrityError,
  type PositionsSnapshot,
  checkAuthorizedShares,
  positionsAsOf,
  shareClassStatesAsOf,
  toDecimal,
  toDecimalOrNull,
} from "@/lib/captable";
import { ledgerEntriesFromPrisma } from "@/lib/captable/from-prisma";
import {
  type JurisdictionPack,
  type PackCompanyContext,
  type ShareClassState,
  getPack,
} from "@/lib/jurisdictions";
import { negativePositionIssue } from "@/lib/transactions/plan";
import type {
  LedgerEntryDraft,
  ValidationIssue,
} from "@/lib/transactions/types";
import type { TPrismaOrTransaction } from "@/server/db";
import {
  type PackFacts,
  loadPackFacts,
  packFactsAsOf,
} from "@/server/jurisdictions/pack-facts";

/** Replays far enough in the future to include every posted entry. */
export const END_OF_TIME = new Date("9999-12-31T23:59:59.999Z");

/**
 * Everything the transactions service needs from the company to plan and
 * validate flows: the posted ledger, equity plans, share classes and the
 * jurisdiction pack. Loaded once per request inside the DB transaction.
 */
export interface LedgerContext {
  companyId: string;
  ledger: LedgerEntry[];
  equityPlans: EquityPlanInput[];
  shareClasses: Array<{
    id: string;
    name: string;
    classType: "COMMON" | "PREFERRED";
    authorized: bigint;
    parValue: string;
  }>;
  pack: JurisdictionPack;
  settings: {
    jurisdictionCode: string;
    entityType: string;
    functionalCurrency: string;
  };
  /** Optional pack facts (valuations, charter, grants, offerings, convertibles). */
  facts?: PackFacts;
}

export async function loadLedgerContext(
  tx: TPrismaOrTransaction,
  companyId: string,
): Promise<LedgerContext> {
  const [rows, plans, classes, settings, facts] = await Promise.all([
    tx.securityTransaction.findMany({
      where: { companyId, status: "POSTED" },
      orderBy: [{ effectiveDate: "asc" }, { sequence: "asc" }],
      // Stored FX for foreign-currency cash (see ledgerEntriesFromPrisma).
      include: { investment: { select: { amount: true, currency: true } } },
    }),
    tx.equityPlan.findMany({
      where: { companyId },
      select: {
        id: true,
        shareClassId: true,
        initialSharesReserved: true,
        defaultCancellatonBehavior: true,
      },
    }),
    tx.shareClass.findMany({
      where: { companyId },
      select: {
        id: true,
        name: true,
        classType: true,
        initialSharesAuthorized: true,
        parValue: true,
      },
    }),
    tx.companySettings.findUnique({
      where: { companyId },
      select: {
        jurisdictionCode: true,
        entityType: true,
        functionalCurrency: true,
      },
    }),
    loadPackFacts(tx, companyId),
  ]);

  const resolved = {
    jurisdictionCode: settings?.jurisdictionCode ?? "GENERIC",
    entityType: settings?.entityType ?? "CORPORATION",
    functionalCurrency: settings?.functionalCurrency ?? "USD",
  };

  return {
    companyId,
    ledger: ledgerEntriesFromPrisma(rows, resolved.functionalCurrency),
    equityPlans: plans.map((p) => ({
      id: p.id,
      shareClassId: p.shareClassId,
      reserved: p.initialSharesReserved,
      cancellationBehavior:
        p.defaultCancellatonBehavior === "RETIRE" ? "RETIRE" : "RETURN_TO_POOL",
    })),
    shareClasses: classes.map((c) => ({
      id: c.id,
      name: c.name,
      classType: c.classType,
      authorized: c.initialSharesAuthorized,
      parValue: c.parValue.toString(),
    })),
    pack: getPack(resolved.jurisdictionCode),
    settings: resolved,
    facts,
  };
}

export function snapshotAsOf(
  ctx: LedgerContext,
  asOf: Date,
  ledger: readonly LedgerEntry[] = ctx.ledger,
): PositionsSnapshot {
  return positionsAsOf(ledger, asOf, {
    equityPlans: ctx.equityPlans,
    functionalCurrency: ctx.settings.functionalCurrency,
  });
}

/** Draft → engine entry, ordered after every existing entry. */
export function draftsToLedgerEntries(
  ctx: LedgerContext,
  drafts: readonly LedgerEntryDraft[],
): LedgerEntry[] {
  const maxSequence = ctx.ledger.reduce(
    (max, e) => (e.sequence > max ? e.sequence : max),
    0n,
  );
  return drafts.map((d, i) => ({
    id: `draft:${d.key}`,
    sequence: maxSequence + BigInt(i + 1),
    type: d.type,
    kind: d.kind,
    status: "POSTED",
    effectiveDate: d.effectiveDate,
    quantity: d.quantity,
    pricePerShare: toDecimalOrNull(d.pricePerShare),
    amount: toDecimalOrNull(d.amount),
    currency: d.currency,
    fromStakeholderId: d.fromStakeholderId,
    toStakeholderId: d.toStakeholderId,
    certificateNumber: null,
    shareClassId: d.shareClassId,
    equityPlanId: d.equityPlanId,
    shareId: d.shareId,
    optionId: d.optionId,
    safeId: d.safeId ?? null,
    convertibleNoteId: d.convertibleNoteId ?? null,
    investmentId: d.investmentId ?? null,
    fundingRoundId: d.fundingRoundId ?? null,
    reversalOfId: d.reversalOfId,
    parentTransactionId: d.parentKey ? `draft:${d.parentKey}` : null,
  }));
}

/** Per-class usage from the engine (issued, reserved for plans, authorized). */
function shareClassStates(
  ctx: LedgerContext,
  snapshot: PositionsSnapshot,
): ShareClassState[] {
  return shareClassStatesAsOf(
    snapshot,
    ctx.shareClasses.map((c) => ({
      id: c.id,
      name: c.name,
      kind: c.classType,
      authorizedShares: c.authorized,
      parValue: toDecimal(c.parValue),
    })),
  );
}

export function packContext(
  ctx: LedgerContext,
  snapshot: PositionsSnapshot,
): PackCompanyContext {
  return {
    asOf: snapshot.asOf,
    companyId: ctx.companyId,
    ...ctx.settings,
    shareClasses: shareClassStates(ctx, snapshot),
    poolReserved: snapshot.pools.reduce(
      (sum, p) => sum + p.granted + p.available,
      0n,
    ),
    latestValuation: null,
    ...(ctx.facts ? packFactsAsOf(ctx.facts, ctx.ledger, snapshot.asOf) : {}),
  };
}

/**
 * Ledger-wide validation of drafts with the engine and the company's pack:
 *  1. replaying the ledger plus drafts must not debit more than any holder
 *     has at any point in time (no negative positions, including backdated
 *     entries and reversals of entries whose units moved on);
 *  2. the resulting share usage must fit the authorized shares (pack hook);
 *  3. each draft must pass the pack's `validate` rules.
 */
export function validateDrafts(
  ctx: LedgerContext,
  drafts: readonly LedgerEntryDraft[],
): ValidationIssue[] {
  const entries = draftsToLedgerEntries(ctx, drafts);

  let after: PositionsSnapshot;
  try {
    after = snapshotAsOf(ctx, END_OF_TIME, [...ctx.ledger, ...entries]);
  } catch (error) {
    if (error instanceof LedgerIntegrityError) {
      return [negativePositionIssue(error.message)];
    }
    throw error;
  }

  const issues: ValidationIssue[] = [];
  const pctx = packContext(ctx, after);

  // Only flag classes whose usage (issued + reserved) this change increases,
  // so a pre-existing overage does not block unrelated corrections.
  const usageBefore = new Map<string, bigint>();
  try {
    for (const c of shareClassStates(ctx, snapshotAsOf(ctx, END_OF_TIME))) {
      usageBefore.set(c.id, c.issued + c.reserved);
    }
  } catch (error) {
    // The drafts repair an inconsistent ledger (e.g. a reversal); compare to 0.
    if (!(error instanceof LedgerIntegrityError)) throw error;
  }
  const increased = new Set(
    pctx.shareClasses
      .filter((c) => c.issued + c.reserved > (usageBefore.get(c.id) ?? 0n))
      .map((c) => c.id),
  );
  for (const issue of checkAuthorizedShares(
    { shareClasses: pctx.shareClasses, proposed: [] },
    ctx.pack,
  )) {
    if (!issue.shareClassId || increased.has(issue.shareClassId)) {
      issues.push({ ...issue });
    }
  }

  for (const entry of entries) {
    const { id: _id, sequence: _sequence, ...proposed } = entry;
    const subject = { type: "transaction" as const, transaction: proposed };
    for (const issue of ctx.pack.validate({ ...pctx, subject })) {
      issues.push({ ...issue });
    }
  }

  return issues;
}
