import type {
  JurisdictionPack,
  PackCompanyContext,
  ProposedTransaction,
  RoundDraft,
  ValidationIssue,
} from "@/lib/jurisdictions/types";
import type { IssuancePlan } from "./issuance-plan";
import type { PackWarningView } from "./types";

/**
 * Turns an issuance plan into the ISSUANCE ledger entries it will post.
 * Pure, so what the user reviewed (preview) is exactly what gets written.
 */
export function buildIssuanceProposals(
  plan: IssuancePlan,
  round: {
    shareClassId: string;
    closingDate: Date;
    fundingRoundId?: string | null;
  },
): ProposedTransaction[] {
  return plan.issuances.map((i) => ({
    type: "ISSUANCE",
    kind: "SHARE",
    status: "POSTED",
    effectiveDate: round.closingDate,
    quantity: i.shares,
    pricePerShare: plan.pricePerShare,
    amount: i.money.amount,
    currency: plan.currency,
    toStakeholderId: i.stakeholderId,
    shareClassId: round.shareClassId,
    fundingRoundId: round.fundingRoundId ?? null,
  }));
}

/** The round as the jurisdiction pack sees it. */
export function buildRoundDraft(
  plan: IssuancePlan,
  shareClassId: string,
): RoundDraft {
  return {
    shareClassId,
    pricePerShare: plan.pricePerShare,
    issuances: [{ shareClassId, quantity: plan.totalShares }],
  };
}

/**
 * Per-investor checks the pack cannot see (it only gets per-class totals):
 *  - error `fundraise.zero_shares`: the amount buys less than one share at
 *    the round price (and no override), so the ISSUANCE would be empty;
 *  - warning `fundraise.shares_exceed_amount`: a manual share override is
 *    worth more than the amount paid (negative residual).
 */
export function issuancePlanIssues(plan: IssuancePlan): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  plan.issuances.forEach((i, idx) => {
    const params = {
      stakeholderId: i.stakeholderId,
      amount: i.money.amount.toFixed(),
      pricePerShare: plan.pricePerShare.toFixed(),
      currency: plan.currency,
    };
    if (i.shares === 0n) {
      issues.push({
        code: "fundraise.zero_shares",
        severity: "error",
        message: `An investment of ${params.amount} ${plan.currency} buys no whole share at ${params.pricePerShare} ${plan.currency} per share.`,
        params,
        field: `investors.${idx}.originalAmount`,
      });
    } else if (i.residual.isNegative()) {
      issues.push({
        code: "fundraise.shares_exceed_amount",
        severity: "warning",
        message: `${i.shares} shares at ${params.pricePerShare} ${plan.currency} are worth more than the ${params.amount} ${plan.currency} paid.`,
        params: { ...params, shares: i.shares.toString() },
        field: `investors.${idx}.shares`,
      });
    }
  });
  return issues;
}

const SEVERITY_ORDER = { error: 0, warning: 1, info: 2 } as const;

/**
 * Validates a round draft with the company's jurisdiction pack. Packs compose
 * the core rules (structure, authorized-shares overflow per class) with their
 * own, e.g. US-DE "preferred class not in the charter → amended & restated
 * charter", BR "contract amendment needed". Duplicates collapse; errors
 * (which block recording) come first.
 */
export function collectRoundIssues({
  pack,
  context,
  round,
  extraIssues = [],
}: {
  pack: Pick<JurisdictionPack, "code" | "validate">;
  context: PackCompanyContext;
  round: RoundDraft;
  /** Issues raised outside the pack, e.g. `issuancePlanIssues(plan)`. */
  extraIssues?: readonly ValidationIssue[];
}): PackWarningView[] {
  const issues: PackWarningView[] = [
    ...extraIssues,
    ...pack
      .validate({ ...context, subject: { type: "round", round } })
      .map((i) => ({ ...i, jurisdictionCode: pack.code })),
  ];

  const seen = new Set<string>();
  const unique: PackWarningView[] = [];
  for (const issue of issues) {
    const key = `${issue.code}|${issue.shareClassId ?? ""}|${
      issue.field ?? ""
    }|${issue.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(issue);
  }

  return unique.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity],
  );
}

export const hasBlockingIssues = (issues: readonly { severity: string }[]) =>
  issues.some((i) => i.severity === "error");
