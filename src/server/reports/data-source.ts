import "server-only";

import {
  type CapTableView,
  Decimal,
  type EquityPlanInput,
  type LedgerEntry,
  buildCapTable,
  positionsAsOf,
  shareClassStatesAsOf,
} from "@/lib/captable";
import { ledgerEntriesFromPrisma } from "@/lib/captable/from-prisma";
import { vestedQuantity, vestingEvents } from "@/lib/captable/vesting";
import type {
  ReportCapTable,
  ReportCapTableView,
  ReportDataSource,
  ReportShareClass,
  ReportVestingGrant,
} from "@/lib/reports/data-source";
import type { ReportCompany } from "@/lib/reports/types";
import type { TPrismaOrTransaction } from "@/server/db";

const ENGINE_VIEW: Record<ReportCapTableView, CapTableView> = {
  "fully-diluted": "FULLY_DILUTED",
  outstanding: "OUTSTANDING",
};

/** Convertible kinds that are not converted in reports (no round modelled). */
const CONVERTIBLE_KINDS = new Set(["SAFE", "CONVERTIBLE_NOTE"]);

/**
 * Production `ReportDataSource`: every query is filtered by `company.id`, and
 * all cap table figures come from the pure engine (`@/lib/captable`).
 * Ledger rows and stakeholders are loaded once per report run.
 */
export const createReportDataSource = (
  company: ReportCompany,
  db: TPrismaOrTransaction,
): ReportDataSource => {
  const companyId = company.id;

  let ledgerPromise: Promise<LedgerEntry[]> | undefined;
  const loadLedger = () => {
    ledgerPromise ??= db.securityTransaction
      .findMany({
        where: { companyId },
        orderBy: { sequence: "asc" },
        // Stored FX for foreign-currency cash (see ledgerEntriesFromPrisma).
        include: { investment: { select: { amount: true, currency: true } } },
      })
      .then((rows) =>
        ledgerEntriesFromPrisma(rows, company.functionalCurrency),
      );
    return ledgerPromise;
  };

  let namesPromise: Promise<Map<string, string>> | undefined;
  const loadNames = () => {
    namesPromise ??= db.stakeholder
      .findMany({ where: { companyId }, select: { id: true, name: true } })
      .then((rows) => new Map(rows.map((r) => [r.id, r.name])));
    return namesPromise;
  };

  const loadEquityPlans = async (): Promise<EquityPlanInput[]> => {
    const plans = await db.equityPlan.findMany({
      where: { companyId },
      select: {
        id: true,
        shareClassId: true,
        initialSharesReserved: true,
        defaultCancellatonBehavior: true,
      },
    });
    return plans.map((plan) => ({
      id: plan.id,
      shareClassId: plan.shareClassId,
      reserved: plan.initialSharesReserved,
      cancellationBehavior:
        plan.defaultCancellatonBehavior === "RETIRE"
          ? "RETIRE"
          : "RETURN_TO_POOL",
    }));
  };

  const snapshotAsOf = async (asOf: Date) =>
    positionsAsOf(await loadLedger(), asOf, {
      equityPlans: await loadEquityPlans(),
      functionalCurrency: company.functionalCurrency,
    });

  const shareClasses = async (
    asOf = new Date(),
  ): Promise<ReportShareClass[]> => {
    const [classes, snapshot] = await Promise.all([
      db.shareClass.findMany({
        where: { companyId },
        orderBy: { idx: "asc" },
        select: {
          id: true,
          name: true,
          prefix: true,
          certificatePrefix: true,
          classType: true,
          initialSharesAuthorized: true,
          parValue: true,
          currency: true,
          boardApprovalDate: true,
        },
      }),
      snapshotAsOf(asOf),
    ]);
    const states = shareClassStatesAsOf(
      snapshot,
      classes.map((sc) => ({
        id: sc.id,
        name: sc.name,
        kind: sc.classType,
        authorizedShares: sc.initialSharesAuthorized,
        parValue: sc.parValue,
      })),
    );
    const issued = new Map(states.map((st) => [st.id, st.issued]));
    // A class exists at `asOf` once board-approved, or earlier if shares were
    // already issued in it (backdated imports).
    const existing = classes.filter(
      (sc) => sc.boardApprovalDate <= asOf || (issued.get(sc.id) ?? 0n) > 0n,
    );
    return existing.map((sc) => ({
      id: sc.id,
      name: sc.name,
      prefix: sc.certificatePrefix ?? sc.prefix,
      classType: sc.classType,
      authorizedShares: sc.initialSharesAuthorized,
      issuedShares: issued.get(sc.id) ?? 0n,
      parValue: sc.parValue,
      currency: sc.currency,
    }));
  };

  const capTable = async ({
    asOf,
    view,
  }: {
    asOf: Date;
    view: ReportCapTableView;
  }): Promise<ReportCapTable> => {
    const [snapshot, names, classes] = await Promise.all([
      snapshotAsOf(asOf),
      loadNames(),
      shareClasses(asOf),
    ]);
    const table = buildCapTable(snapshot, { view: ENGINE_VIEW[view] });

    const unconverted = snapshot.positions.filter((p) =>
      CONVERTIBLE_KINDS.has(p.kind),
    );
    const assumptions = [...table.assumptions];
    if (view === "fully-diluted" && unconverted.length > 0) {
      assumptions.push(
        `${unconverted.length} outstanding convertible(s) are not included as-converted: no priced round is modelled in this report.`,
      );
    }

    const hundred = new Decimal(100);
    const holdings = table.rows.map((row) => ({
      stakeholderId: row.stakeholderId,
      stakeholderName: names.get(row.stakeholderId) ?? row.stakeholderId,
      sharesByClassId: row.sharesByClass,
      options: row.options + row.warrants,
      asConverted: row.convertiblesAsConverted,
      total: row.total,
      percent: new Decimal(row.ownership).times(hundred),
      capitalInvested: row.invested,
    }));

    // Rows only cover current holders; the engine total also counts cash
    // from holders who have since exited.
    const shownInvested = holdings.reduce(
      (acc, h) => acc.plus(h.capitalInvested),
      new Decimal(0),
    );
    if (!table.totalInvested.eq(shownInvested)) {
      assumptions.push(
        `Total capital invested to date is ${table.totalInvested.toFixed(2)} ${
          company.functionalCurrency
        }, including holders who no longer hold shares; the table only shows current holders.`,
      );
    }

    return {
      asOf,
      view,
      currency: company.functionalCurrency,
      shareClasses: classes,
      holdings,
      poolAvailable: table.availablePool,
      poolPercent: new Decimal(table.availablePoolOwnership).times(hundred),
      totalShares: table.total,
      totalCapitalInvested: shownInvested,
      assumptions,
    };
  };

  const vesting = async ({
    asOf,
  }: { asOf: Date }): Promise<ReportVestingGrant[]> => {
    const select = {
      id: true,
      quantity: true,
      issueDate: true,
      vestingStartDate: true,
      cliffMonths: true,
      vestingMonths: true,
      stakeholder: { select: { name: true } },
    } as const;
    const [shares, options] = await Promise.all([
      db.share.findMany({
        where: {
          companyId,
          status: { not: "DRAFT" },
          issueDate: { lte: asOf },
        },
        select: { ...select, certificateId: true },
        orderBy: { issueDate: "asc" },
      }),
      db.option.findMany({
        where: {
          companyId,
          status: { notIn: ["DRAFT", "CANCELLED", "EXPIRED"] },
          issueDate: { lte: asOf },
        },
        select: { ...select, grantId: true },
        orderBy: { issueDate: "asc" },
      }),
    ]);

    const grant = (
      g: (typeof shares)[number] | (typeof options)[number],
      kind: "SHARE" | "OPTION",
      ref: string,
    ): ReportVestingGrant => {
      const schedule = {
        quantity: g.quantity,
        startDate: g.vestingStartDate,
        vestingMonths: g.vestingMonths,
        cliffMonths: g.cliffMonths,
      };
      const vested = vestedQuantity(schedule, asOf);
      const next = vestingEvents(schedule).find((e) => e.date > asOf);
      return {
        securityId: g.id,
        securityRef: ref,
        securityKind: kind,
        stakeholderName: g.stakeholder.name,
        quantity: g.quantity,
        vestingStartDate: g.vestingStartDate,
        cliffMonths: g.cliffMonths,
        vestingMonths: g.vestingMonths,
        vested,
        unvested: g.quantity - vested,
        nextVestingDate: next?.date ?? null,
        issueDate: g.issueDate,
      };
    };

    return [
      ...shares.map((s) => grant(s, "SHARE", s.certificateId)),
      ...options.map((o) => grant(o, "OPTION", o.grantId)),
    ];
  };

  return {
    shareClasses: () => shareClasses(),
    stakeholders: async () => {
      const rows = await db.stakeholder.findMany({
        where: { companyId },
        orderBy: { createdAt: "asc" },
        select: {
          id: true,
          name: true,
          email: true,
          institutionName: true,
          stakeholderType: true,
          currentRelationship: true,
          country: true,
          createdAt: true,
        },
      });
      return rows.map((s) => ({
        id: s.id,
        name: s.name,
        email: s.email,
        institutionName: s.institutionName,
        type: s.stakeholderType,
        relationship: s.currentRelationship,
        country: s.country,
        createdAt: s.createdAt,
      }));
    },
    capTable,
    ledger: async ({ asOf }) => {
      const rows = await db.securityTransaction.findMany({
        where: { companyId, status: "POSTED", effectiveDate: { lte: asOf } },
        orderBy: [{ effectiveDate: "asc" }, { sequence: "asc" }],
        select: {
          id: true,
          type: true,
          kind: true,
          effectiveDate: true,
          certificateNumber: true,
          cancelledCertificateNumber: true,
          quantity: true,
          pricePerShare: true,
          amount: true,
          currency: true,
          reversalOfId: true,
          createdAt: true,
          shareClass: { select: { name: true } },
          fromStakeholder: { select: { name: true } },
          toStakeholder: { select: { name: true } },
        },
      });
      return rows.map((r) => ({
        id: r.id,
        type: r.type,
        effectiveDate: r.effectiveDate,
        securityKind: r.kind,
        securityRef: r.certificateNumber ?? r.cancelledCertificateNumber,
        shareClassName: r.shareClass?.name ?? null,
        fromStakeholderName: r.fromStakeholder?.name ?? null,
        toStakeholderName: r.toStakeholder?.name ?? null,
        quantity: r.quantity,
        pricePerShare: r.pricePerShare,
        amount: r.amount,
        currency: r.currency,
        reversalOfId: r.reversalOfId,
        createdAt: r.createdAt,
      }));
    },
    vesting,
    // No FX provider exists yet; packs needing FX must handle null
    // (e.g. accept a user-entered rate as a report parameter).
    fxRate: async () => null,
  };
};
