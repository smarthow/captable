import "server-only";

import { generatePublicId } from "@/common/id";
import { Decimal, toDecimal } from "@/lib/captable/decimal";
import { buildIssuancePlan } from "@/lib/fundraise/issuance-plan";
import {
  type PreRoundCapitalization,
  toProFormaInput,
  toProFormaView,
} from "@/lib/fundraise/pro-forma";
import {
  buildIssuanceProposals,
  buildRoundDraft,
  collectRoundIssues,
  hasBlockingIssues,
  issuancePlanIssues,
} from "@/lib/fundraise/round-validation";
import type {
  TModelRound,
  TRecordRound,
  TSaveScenario,
} from "@/lib/fundraise/schema";
import type {
  FundingRoundView,
  InvestmentView,
  IssuancePreviewView,
  PackWarningView,
  ProFormaView,
} from "@/lib/fundraise/types";
import {
  type Actor,
  type TAuthorizeAction,
  assertAuthorized,
  authorize,
} from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import type { TPrisma, TPrismaOrTransaction } from "@/server/db";
import { LedgerWriteError } from "@/server/transactions/ledger-writer";
import {
  engine,
  loadPackContext,
  loadPreRoundCapitalization,
  loadSettings,
  postIssuance,
} from "./adapter";

/**
 * Fundraise service layer shared by tRPC, the REST API and MCP tools. Every
 * entry point authorizes on the "fundraise" subject and every mutation writes
 * an Audit row in the same transaction.
 */

export type FundraiseDeps = {
  db: TPrisma;
  actor: Actor;
  companyId: string;
  /** For Audit context and summaries. */
  request: { requestIp: string; userAgent: string; actorName: string };
};

export class FundraiseError extends Error {
  constructor(
    public readonly code:
      | "BLOCKING_ISSUES"
      | "NOT_FOUND"
      | "NOT_A_SCENARIO"
      | "INVALID_INPUT",
    message: string,
    public readonly issues: PackWarningView[] = [],
  ) {
    super(message);
    this.name = "FundraiseError";
  }
}

const can = (
  deps: FundraiseDeps,
  action: TAuthorizeAction,
  tx?: TPrismaOrTransaction,
) =>
  assertAuthorized(deps.actor, "fundraise", action, deps.companyId, {
    tx: tx ?? deps.db,
  });

const auditBase = (deps: FundraiseDeps) => ({
  companyId: deps.companyId,
  actor: { type: "user" as const, id: deps.actor.userId },
  context: {
    requestIp: deps.request.requestIp,
    userAgent: deps.request.userAgent,
  },
});

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const str = (v: { toString(): string } | null | undefined) =>
  v === null || v === undefined ? null : v.toString();

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export type FundraiseContextView = {
  functionalCurrency: string;
  locale: string;
  jurisdictionCode: string;
  canWrite: boolean;
  shareClasses: { id: string; name: string }[];
  stakeholders: { id: string; name: string }[];
};

/** Company settings + permissions needed to render the Investments page. */
export async function getContext(
  deps: FundraiseDeps,
): Promise<FundraiseContextView> {
  await can(deps, "read");
  const [settings, write, shareClasses, stakeholders] = await Promise.all([
    loadSettings(deps.db, deps.companyId),
    authorize(deps.actor, "fundraise", "create", deps.companyId, {
      tx: deps.db,
    }),
    deps.db.shareClass.findMany({
      where: { companyId: deps.companyId },
      select: { id: true, name: true },
      orderBy: { idx: "asc" },
    }),
    deps.db.stakeholder.findMany({
      where: { companyId: deps.companyId },
      select: { id: true, name: true, institutionName: true },
      orderBy: { name: "asc" },
    }),
  ]);

  return {
    functionalCurrency: settings.functionalCurrency,
    locale: settings.locale,
    jurisdictionCode: settings.jurisdictionCode,
    canWrite: write.allowed,
    shareClasses,
    stakeholders: stakeholders.map((s) => ({
      id: s.id,
      name: s.institutionName ? `${s.institutionName} - ${s.name}` : s.name,
    })),
  };
}

export async function listRounds(
  deps: FundraiseDeps,
): Promise<FundingRoundView[]> {
  await can(deps, "read");
  const rounds = await deps.db.fundingRound.findMany({
    where: { companyId: deps.companyId },
    orderBy: [{ closingDate: "desc" }, { createdAt: "desc" }],
    include: {
      shareClass: { select: { name: true } },
      investments: {
        select: { amount: true, shares: true, stakeholderId: true },
      },
      _count: { select: { documents: true } },
    },
  });

  return rounds.map((r) => {
    let sharesIssued = 0n;
    let amountRaised = new Decimal(0);
    for (const i of r.investments) {
      sharesIssued += i.shares;
      amountRaised = amountRaised.add(toDecimal(i.amount));
    }
    return {
      id: r.id,
      name: r.name,
      roundType: r.roundType,
      status: r.status,
      currency: r.currency,
      shareClassName: r.shareClass?.name ?? null,
      closingDate: iso(r.closingDate),
      pricePerShare: str(r.pricePerShare),
      preMoneyValuation: str(r.preMoneyValuation),
      postMoneyValuation:
        r.preMoneyValuation && r.newMoney
          ? toDecimal(r.preMoneyValuation).add(toDecimal(r.newMoney)).toFixed()
          : null,
      amountRaised: amountRaised.toFixed(),
      sharesIssued: sharesIssued.toString(),
      investorCount: new Set(r.investments.map((i) => i.stakeholderId)).size,
      documentCount: r._count.documents,
    };
  });
}

export async function listInvestments(
  deps: FundraiseDeps,
): Promise<InvestmentView[]> {
  await can(deps, "read");
  const rows = await deps.db.investment.findMany({
    where: { companyId: deps.companyId },
    orderBy: [{ date: "desc" }, { createdAt: "desc" }],
    include: {
      stakeholder: { select: { name: true, institutionName: true } },
      shareClass: { select: { name: true } },
      fundingRound: { select: { name: true } },
    },
  });

  return rows.map((i) => ({
    id: i.id,
    roundId: i.fundingRoundId,
    roundName: i.fundingRound?.name ?? null,
    stakeholderId: i.stakeholderId,
    stakeholderName: i.stakeholder.institutionName ?? i.stakeholder.name,
    shareClassName: i.shareClass.name,
    date: i.date.toISOString(),
    amount: i.amount.toFixed(),
    currency: i.currency,
    originalAmount: (i.originalAmount ?? i.amount).toFixed(),
    originalCurrency: i.originalCurrency ?? i.currency,
    fxRate: (i.fxRate ?? 1).toString(),
    fxDate: iso(i.fxDate),
    shares: i.shares.toString(),
  }));
}

// ---------------------------------------------------------------------------
// Record a priced round
// ---------------------------------------------------------------------------

async function assembleRound(
  tx: TPrismaOrTransaction,
  companyId: string,
  input: TRecordRound,
) {
  const settings = await loadSettings(tx, companyId);
  const shareClass = await tx.shareClass.findFirst({
    where: { id: input.shareClassId, companyId },
    select: { id: true },
  });
  const stakeholderCount = await tx.stakeholder.count({
    where: {
      companyId,
      id: { in: input.investors.map((i) => i.stakeholderId) },
    },
  });
  if (!shareClass || stakeholderCount !== input.investors.length) {
    throw new FundraiseError(
      "NOT_FOUND",
      "Share class or investor not found in this company",
    );
  }

  const plan = buildIssuancePlan(input, settings.functionalCurrency);
  const context = await loadPackContext(
    tx,
    companyId,
    settings,
    input.closingDate,
  );
  const issues = collectRoundIssues({
    pack: settings.pack,
    context,
    round: buildRoundDraft(plan, input.shareClassId),
    extraIssues: issuancePlanIssues(plan),
  });

  return { settings, plan, issues };
}

export async function previewRound(
  deps: FundraiseDeps,
  input: TRecordRound,
): Promise<IssuancePreviewView> {
  await can(deps, "read");
  const { plan, issues } = await assembleRound(deps.db, deps.companyId, input);
  return {
    currency: plan.currency,
    pricePerShare: plan.pricePerShare.toFixed(),
    totalAmount: plan.totalAmount.toFixed(),
    totalShares: plan.totalShares.toString(),
    issuances: plan.issuances.map((i) => ({
      stakeholderId: i.stakeholderId,
      originalAmount: i.money.originalAmount.toFixed(),
      originalCurrency: i.money.originalCurrency,
      fxRate: i.money.fxRate.toFixed(),
      amount: i.money.amount.toFixed(),
      shares: i.shares.toString(),
      residual: i.residual.toFixed(),
      sharesOverridden: i.sharesOverridden,
    })),
    warnings: issues,
  };
}

/**
 * Records a closed priced round: FundingRound (CLOSED), one Investment and
 * one ISSUANCE ledger entry per investor, round documents, and an Audit row,
 * all in one transaction. Re-validates against the jurisdiction pack inside
 * the transaction and refuses when any issue has severity "error".
 */
export async function recordRound(
  deps: FundraiseDeps,
  input: TRecordRound,
): Promise<{ roundId: string; issues: PackWarningView[] }> {
  try {
    return await recordRoundTx(deps, input);
  } catch (error) {
    // The ledger writer re-validates each issuance; surface its issues the
    // same way as round-level pack errors.
    if (error instanceof LedgerWriteError) {
      throw new FundraiseError(
        "BLOCKING_ISSUES",
        error.message,
        error.issues.map((i) => ({ ...i })),
      );
    }
    throw error;
  }
}

function recordRoundTx(
  deps: FundraiseDeps,
  input: TRecordRound,
): Promise<{ roundId: string; issues: PackWarningView[] }> {
  return deps.db.$transaction(async (tx) => {
    const membership = await can(deps, "create", tx);

    const { settings, plan, issues } = await assembleRound(
      tx,
      deps.companyId,
      input,
    );
    if (hasBlockingIssues(issues)) {
      throw new FundraiseError(
        "BLOCKING_ISSUES",
        issues
          .filter((i) => i.severity === "error")
          .map((i) => i.message)
          .join(" "),
        issues,
      );
    }

    if (input.fromScenarioId) {
      const scenario = await tx.fundingRound.findFirst({
        where: { id: input.fromScenarioId, companyId: deps.companyId },
        select: { status: true },
      });
      if (scenario?.status !== "SCENARIO") {
        throw new FundraiseError("NOT_A_SCENARIO", "Scenario not found");
      }
    }

    const round = await tx.fundingRound.create({
      data: {
        companyId: deps.companyId,
        name: input.name,
        roundType: input.roundType,
        status: "CLOSED",
        currency: settings.functionalCurrency,
        shareClassId: input.shareClassId,
        pricePerShare: plan.pricePerShare.toFixed(),
        preMoneyValuation: input.preMoneyValuation ?? null,
        newMoney: plan.totalAmount.toFixed(),
        closingDate: input.closingDate,
        boardApprovalDate: input.boardApprovalDate ?? null,
      },
      select: { id: true },
    });

    // Proposals are rebuilt with the round id so ledger rows link to it.
    const proposals = buildIssuanceProposals(plan, {
      shareClassId: input.shareClassId,
      closingDate: input.closingDate,
      fundingRoundId: round.id,
    });

    for (const [idx, issuance] of plan.issuances.entries()) {
      const proposal = proposals[idx];
      if (!proposal) throw new Error("Issuance plan and proposals diverged");
      const investment = await tx.investment.create({
        data: {
          companyId: deps.companyId,
          fundingRoundId: round.id,
          stakeholderId: issuance.stakeholderId,
          shareClassId: input.shareClassId,
          date: input.closingDate,
          amount: issuance.money.amount.toFixed(),
          currency: issuance.money.currency,
          originalAmount: issuance.money.originalAmount.toFixed(),
          originalCurrency: issuance.money.originalCurrency,
          fxRate: issuance.money.fxRate.toFixed(),
          fxDate: issuance.money.fxDate,
          shares: issuance.shares,
          comments: issuance.comments,
        },
        select: { id: true },
      });
      await postIssuance(tx, {
        companyId: deps.companyId,
        actor: {
          userId: deps.actor.userId,
          requestIp: deps.request.requestIp,
          userAgent: deps.request.userAgent,
        },
        proposal: {
          ...proposal,
          toStakeholderId: issuance.stakeholderId,
          shareClassId: input.shareClassId,
        },
        investmentId: investment.id,
        boardApprovalDate: input.boardApprovalDate ?? null,
      });
    }

    for (const doc of input.documents) {
      const bucket = await tx.bucket.findFirst({
        where: { id: doc.bucketId },
        select: { id: true },
      });
      if (!bucket) {
        throw new FundraiseError("NOT_FOUND", "Uploaded document not found");
      }
      await tx.document.create({
        data: {
          name: doc.name,
          publicId: generatePublicId(),
          bucketId: doc.bucketId,
          uploaderId: membership.memberId,
          companyId: deps.companyId,
          fundingRoundId: round.id,
        },
      });
    }

    if (input.fromScenarioId) {
      // The scenario stays as history; it is superseded by the closed round.
      await tx.fundingRound.update({
        where: { id: input.fromScenarioId },
        data: { status: "CANCELLED" },
      });
    }

    await Audit.create(
      {
        ...auditBase(deps),
        action: "fundingRound.recorded",
        target: [
          { type: "fundingRound", id: round.id },
          { type: "company", id: deps.companyId },
        ],
        summary: `${deps.request.actorName} recorded the ${input.name} round: ${
          plan.totalShares
        } shares issued to ${
          plan.issuances.length
        } investor(s) for ${plan.totalAmount.toFixed()} ${plan.currency}.`,
      },
      tx,
    );

    return { roundId: round.id, issues };
  });
}

// ---------------------------------------------------------------------------
// Pro-forma modeler and scenarios
// ---------------------------------------------------------------------------

async function runModel(
  db: TPrismaOrTransaction,
  companyId: string,
  model: TModelRound,
): Promise<{ view: ProFormaView; cap: PreRoundCapitalization }> {
  const settings = await loadSettings(db, companyId);
  const asOf = model.asOf ?? new Date();
  const cap = await loadPreRoundCapitalization(db, companyId, settings, asOf);
  const result = engine.modelPricedRound(toProFormaInput(model, cap));
  const view = toProFormaView({
    model,
    cap,
    result,
    ownershipFractions: engine.ownershipFractions,
  });
  view.assumptions.push(...cap.assumptions);
  return { view, cap };
}

/** Pure pro-forma: reads the cap table, runs the engine, persists nothing. */
export async function modelRound(
  deps: FundraiseDeps,
  input: TModelRound,
): Promise<ProFormaView> {
  await can(deps, "read");
  return (await runModel(deps.db, deps.companyId, input)).view;
}

/** Saves a modeled round as a SCENARIO. Nothing is issued. */
export function saveScenario(
  deps: FundraiseDeps,
  input: TSaveScenario,
): Promise<{ roundId: string }> {
  return deps.db.$transaction(async (tx) => {
    await can(deps, "create", tx);
    const { view } = await runModel(tx, deps.companyId, input.model);

    const round = await tx.fundingRound.create({
      data: {
        companyId: deps.companyId,
        name: input.name,
        roundType: input.roundType,
        status: "SCENARIO",
        currency: view.currency,
        preMoneyValuation: view.preMoneyValuation,
        newMoney: view.newMoney,
        pricePerShare: view.pricePerShare,
        targetPoolPct: input.model.targetPostPoolPct,
        // Inputs and outputs are snapshotted as strings (JSON-safe).
        scenario: {
          input: {
            ...input.model,
            asOf: input.model.asOf?.toISOString(),
          },
          output: view,
        },
      },
      select: { id: true },
    });

    await Audit.create(
      {
        ...auditBase(deps),
        action: "fundingRound.scenario-saved",
        target: [{ type: "fundingRound", id: round.id }],
        summary: `${deps.request.actorName} saved the round scenario "${input.name}" (${view.newMoney} ${view.currency} at ${view.preMoneyValuation} pre-money).`,
      },
      tx,
    );

    return { roundId: round.id };
  });
}

export async function deleteScenario(
  deps: FundraiseDeps,
  roundId: string,
): Promise<void> {
  await deps.db.$transaction(async (tx) => {
    await can(deps, "delete", tx);
    const round = await tx.fundingRound.findFirst({
      where: { id: roundId, companyId: deps.companyId },
      select: { status: true, name: true },
    });
    if (!round) throw new FundraiseError("NOT_FOUND", "Round not found");
    if (round.status !== "SCENARIO") {
      throw new FundraiseError(
        "NOT_A_SCENARIO",
        "Only scenarios can be deleted; recorded rounds are corrected through the ledger.",
      );
    }
    await tx.fundingRound.delete({ where: { id: roundId } });
    await Audit.create(
      {
        ...auditBase(deps),
        action: "fundingRound.scenario-deleted",
        target: [{ type: "fundingRound", id: roundId }],
        summary: `${deps.request.actorName} deleted the round scenario "${round.name}".`,
      },
      tx,
    );
  });
}
