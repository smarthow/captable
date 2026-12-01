import type {
  JurisdictionPack,
  PackCompanyContext,
  ProposedTransaction,
  RoundDraft,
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
}: {
  pack: Pick<JurisdictionPack, "code" | "validate">;
  context: PackCompanyContext;
  round: RoundDraft;
}): PackWarningView[] {
  const issues = pack.validate({
    ...context,
    subject: { type: "round", round },
  });

  const seen = new Set<string>();
  const unique: PackWarningView[] = [];
  for (const issue of issues) {
    const key = `${issue.code}|${issue.shareClassId ?? ""}|${issue.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push({ ...issue, jurisdictionCode: pack.code });
  }

  return unique.sort(
    (a, b) => SEVERITY_ORDER[a.severity] - SEVERITY_ORDER[b.severity],
  );
}

export const hasBlockingIssues = (issues: readonly { severity: string }[]) =>
  issues.some((i) => i.severity === "error");
