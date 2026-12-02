/**
 * Optional `PackCompanyContext` facts that jurisdiction packs use for
 * validation and compliance (409A history, charter, 83(b) grants, Form D
 * offerings, convertible maturities).
 *
 * `loadPackFacts` runs a few cheap, company-scoped queries; `packFactsAsOf`
 * is pure and projects them onto a date. Facts with no data source in the
 * schema (capital, corporate acts, as-converted by class) are left
 * `undefined`, which packs treat as "unknown".
 */
import type { Decimal } from "@/lib/captable/decimal";
import { toDecimal } from "@/lib/captable/decimal";
import type { LedgerEntry, SecurityKind } from "@/lib/captable/types";
import type { PackCompanyContext, PackValuation } from "@/lib/jurisdictions";
import type { TPrismaOrTransaction } from "@/server/db";

/** Raw facts for one company, independent of the as-of date. */
export interface PackFacts {
  incorporationDate: Date | null;
  /** All valuations, newest first. */
  valuations: PackValuation[];
  /** `null` when the company has no settings row (charter unknown). */
  charter: {
    amendedAndRestated: boolean;
    effectiveDate: Date | null;
    authorizedClassIds: string[];
  } | null;
  /** Issued (non-draft) share grants, with whether they vest. */
  shareGrants: Array<{
    id: string;
    stakeholderId: string;
    stakeholderName?: string;
    grantDate: Date;
    quantity: bigint;
    hasVesting: boolean;
  }>;
  /** Funding rounds that may have sold securities. */
  rounds: Array<{
    id: string;
    name: string;
    roundType: string | null;
    currency: string;
  }>;
  /** SAFEs and notes that are (or were) outstanding. */
  convertibles: Array<{
    id: string;
    stakeholderId: string;
    kind: Extract<SecurityKind, "SAFE" | "CONVERTIBLE_NOTE">;
    templateCode: string | null;
    principal: Decimal;
    currency: string;
    issueDate: Date;
    maturityDate: Date | null;
    /** Stopped accruing (converted / repaid); null while outstanding. */
    settledAt: Date | null;
  }>;
}

/** Record statuses that mean the security was actually issued. */
const ISSUED_SHARE_STATUSES = ["ACTIVE", "SIGNED"] as const;

export async function loadPackFacts(
  tx: TPrismaOrTransaction,
  companyId: string,
): Promise<PackFacts> {
  const [company, settings, classes, valuations, shares, rounds, safes, notes] =
    await Promise.all([
      tx.company.findUnique({
        where: { id: companyId },
        select: { incorporationDate: true },
      }),
      tx.companySettings.findUnique({
        where: { companyId },
        select: {
          charterAmendedAndRestated: true,
          charterEffectiveDate: true,
        },
      }),
      tx.shareClass.findMany({
        where: { companyId, authorizedInCharter: true },
        select: { id: true },
      }),
      tx.valuation.findMany({
        where: { companyId },
        orderBy: { effectiveDate: "desc" },
        select: {
          id: true,
          type: true,
          effectiveDate: true,
          expiresAt: true,
          fmvPerShare: true,
        },
      }),
      tx.share.findMany({
        where: { companyId, status: { in: [...ISSUED_SHARE_STATUSES] } },
        select: {
          id: true,
          stakeholderId: true,
          issueDate: true,
          quantity: true,
          vestingMonths: true,
          stakeholder: { select: { name: true } },
        },
      }),
      tx.fundingRound.findMany({
        where: { companyId, status: { not: "SCENARIO" } },
        select: { id: true, name: true, roundType: true, currency: true },
      }),
      tx.safe.findMany({
        where: { companyId, status: "ACTIVE" },
        select: {
          id: true,
          stakeholderId: true,
          instrumentTemplateCode: true,
          capital: true,
          currency: true,
          issueDate: true,
        },
      }),
      tx.convertibleNote.findMany({
        where: {
          companyId,
          status: { in: ["ACTIVE", "CONVERTED", "REPAID"] },
        },
        select: {
          id: true,
          status: true,
          stakeholderId: true,
          instrumentTemplateCode: true,
          capital: true,
          currency: true,
          issueDate: true,
          maturityDate: true,
          settledAt: true,
        },
      }),
    ]);

  return {
    incorporationDate: company?.incorporationDate ?? null,
    valuations: valuations.map((v) => ({
      id: v.id,
      type: v.type,
      effectiveDate: v.effectiveDate,
      expiresAt: v.expiresAt,
      fmvPerShare: toDecimal(v.fmvPerShare),
    })),
    charter: settings
      ? {
          amendedAndRestated: settings.charterAmendedAndRestated,
          effectiveDate: settings.charterEffectiveDate,
          authorizedClassIds: classes.map((c) => c.id),
        }
      : null,
    shareGrants: shares.map((s) => ({
      id: s.id,
      stakeholderId: s.stakeholderId,
      stakeholderName: s.stakeholder?.name ?? undefined,
      grantDate: s.issueDate,
      quantity: s.quantity,
      hasVesting: s.vestingMonths > 0,
    })),
    rounds,
    convertibles: [
      ...safes.map((s) => ({
        id: s.id,
        stakeholderId: s.stakeholderId,
        kind: "SAFE" as const,
        templateCode: s.instrumentTemplateCode,
        principal: toDecimal(s.capital),
        currency: s.currency,
        issueDate: s.issueDate,
        maturityDate: null,
        settledAt: null,
      })),
      // Converted / repaid notes are kept only when we know when they
      // settled, so as-of projections before that date still include them.
      ...notes
        .filter((n) => n.status === "ACTIVE" || n.settledAt !== null)
        .map((n) => ({
          id: n.id,
          stakeholderId: n.stakeholderId,
          kind: "CONVERTIBLE_NOTE" as const,
          templateCode: n.instrumentTemplateCode,
          principal: toDecimal(n.capital),
          currency: n.currency,
          issueDate: n.issueDate,
          maturityDate: n.maturityDate,
          settledAt: n.settledAt,
        })),
    ],
  };
}

/**
 * Keys that must always come from the ledger snapshot or company settings,
 * never from facts: `packContext()` spreads the facts into a context that is
 * validated against ledger + drafts.
 */
type SnapshotOrSettingsKey =
  | "asOf"
  | "companyId"
  | "jurisdictionCode"
  | "entityType"
  | "functionalCurrency"
  | "shareClasses"
  | "poolReserved";

export type PackContextFacts = Pick<
  PackCompanyContext,
  | "incorporationDate"
  | "valuations"
  | "latestValuation"
  | "charter"
  | "restrictedGrants"
  | "offerings"
  | "convertibles"
>;

// Compile-time guard: facts can never override snapshot/settings values.
const _factsNeverOverrideSnapshot: Extract<
  keyof PackContextFacts,
  SnapshotOrSettingsKey
> extends never
  ? true
  : never = true;
void _factsNeverOverrideSnapshot;

/**
 * Project raw facts onto `asOf`:
 *  - valuations effective by the date (newest first) and the latest one;
 *  - charter as stored (undefined when unknown);
 *  - share grants issued by the date;
 *  - offerings = rounds with at least one POSTED issuance by the date; the
 *    first sale is the earliest one, the amount their sum in the round
 *    currency (rows in other currencies are not added);
 *  - convertibles issued by the date and not yet settled.
 */
export function packFactsAsOf(
  facts: PackFacts,
  ledger: readonly LedgerEntry[],
  asOf: Date,
): PackContextFacts {
  const t = asOf.getTime();
  const valuations = facts.valuations.filter(
    (v) => v.effectiveDate.getTime() <= t,
  );

  const roundCurrency = new Map(facts.rounds.map((r) => [r.id, r.currency]));
  const sales = new Map<string, { first: Date; amount: Decimal }>();
  for (const e of ledger) {
    const roundId = e.fundingRoundId;
    if (
      !roundId ||
      !roundCurrency.has(roundId) ||
      e.type !== "ISSUANCE" ||
      e.status !== "POSTED" ||
      e.effectiveDate.getTime() > t
    ) {
      continue;
    }
    const sale = sales.get(roundId) ?? {
      first: e.effectiveDate,
      amount: toDecimal(0),
    };
    if (e.effectiveDate.getTime() < sale.first.getTime()) {
      sale.first = e.effectiveDate;
    }
    // Only amounts in the round currency are summed (no cross-currency sums).
    if (e.amount && e.currency === roundCurrency.get(roundId)) {
      sale.amount = sale.amount.plus(e.amount);
    }
    sales.set(roundId, sale);
  }

  return {
    incorporationDate: facts.incorporationDate,
    valuations,
    latestValuation: valuations[0] ?? null,
    charter: facts.charter ?? undefined,
    restrictedGrants: facts.shareGrants.filter(
      (g) => g.grantDate.getTime() <= t,
    ),
    offerings: facts.rounds.flatMap((r) => {
      const sale = sales.get(r.id);
      if (!sale) return [];
      return [
        {
          id: r.id,
          firstSaleDate: sale.first,
          amount: sale.amount,
          currency: r.currency,
          kind: r.roundType ?? r.name,
          name: r.name,
        },
      ];
    }),
    convertibles: facts.convertibles
      .filter(
        (c) =>
          c.issueDate.getTime() <= t &&
          (c.settledAt === null || c.settledAt.getTime() > t),
      )
      .map(({ settledAt: _settledAt, ...c }) => c),
  };
}
