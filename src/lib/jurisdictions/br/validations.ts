import { Decimal } from "@/lib/captable/decimal";
import type { RuleIssue } from "../shared/rules";

const P = "br";
const ZERO = new Decimal(0);

export interface CapitalClass {
  classId: string;
  name: string;
  classType: "COMMON" | "PREFERRED";
  /**
   * Voting rights: preferred shares without votes or with restricted votes
   * both count toward the 50% limit (Lei 6.404/76 art. 15 §2º).
   */
  voting: "FULL" | "RESTRICTED" | "NONE";
  /** Quotas or shares subscribed. */
  subscribed: bigint;
  /** Nominal value per unit; `null` for S.A. shares without par value. */
  nominalValue: Decimal | null;
  /** Amount subscribed for this class (price paid incl. premium excluded). */
  capitalAllocated?: Decimal;
}

export interface CapitalSocialInput {
  entityType: "LTDA" | "SA";
  /** Capital social declared in the contrato/estatuto social. */
  declaredCapital: Decimal;
  /** Capital paid in (integralizado). */
  paidInCapital: Decimal;
  classes: CapitalClass[];
  /** S.A. authorized capital (capital autorizado), if any. */
  authorizedCapital?: Decimal | null;
}

/** Sum of subscribed units × nominal value, or allocated capital when no par. */
export function subscribedCapital(classes: CapitalClass[]): Decimal {
  return classes.reduce((sum, c) => {
    if (c.nominalValue) {
      return sum.plus(c.nominalValue.times(c.subscribed.toString()));
    }
    return sum.plus(c.capitalAllocated ?? ZERO);
  }, ZERO);
}

/**
 * Capital social consistency checks for Ltda (Código Civil arts. 1.052–1.059)
 * and S.A. (Lei 6.404/76 arts. 5º, 11, 15, 168).
 */
export function validateCapitalSocial(input: CapitalSocialInput): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const total = subscribedCapital(input.classes);

  if (input.entityType === "LTDA") {
    for (const c of input.classes) {
      if (!c.nominalValue || !c.nominalValue.greaterThan(0)) {
        issues.push({
          code: `${P}.quota_nominal_value_required`,
          severity: "error",
          subjectId: c.classId,
          shareClassId: c.classId,
          reference: "Código Civil art. 1.055",
          message: `${c.name}: quotas must have a positive nominal value.`,
          params: { className: c.name },
        });
      }
    }
  }

  if (!total.equals(input.declaredCapital)) {
    issues.push({
      code: `${P}.capital_social_mismatch`,
      severity: "error",
      reference:
        input.entityType === "LTDA"
          ? "Código Civil arts. 997, III e 1.055"
          : "Lei 6.404/76 art. 5º",
      message: `Subscribed capital (${total.toFixed(
        2,
      )}) differs from the declared capital social (${input.declaredCapital.toFixed(
        2,
      )}). Register an amendment (alteração contratual / estatutária).`,
      params: {
        subscribed: total.toFixed(2),
        declared: input.declaredCapital.toFixed(2),
      },
    });
  }

  if (input.paidInCapital.isNegative()) {
    issues.push({
      code: `${P}.paid_in_negative`,
      severity: "error",
      message: "Paid-in capital cannot be negative.",
    });
  } else if (input.paidInCapital.greaterThan(input.declaredCapital)) {
    issues.push({
      code: `${P}.paid_in_exceeds_capital`,
      severity: "error",
      message: `Paid-in capital (${input.paidInCapital.toFixed(
        2,
      )}) exceeds the subscribed capital social (${input.declaredCapital.toFixed(
        2,
      )}).`,
      params: {
        paidIn: input.paidInCapital.toFixed(2),
        declared: input.declaredCapital.toFixed(2),
      },
    });
  }

  if (input.entityType === "SA") {
    const allShares = input.classes.reduce((s, c) => s + c.subscribed, 0n);
    const nonVoting = input.classes
      .filter((c) => c.classType === "PREFERRED" && c.voting !== "FULL")
      .reduce((s, c) => s + c.subscribed, 0n);
    // Non-voting (or restricted-vote) preferred shares ≤ 50% of all shares.
    if (allShares > 0n && nonVoting * 2n > allShares) {
      issues.push({
        code: `${P}.non_voting_preferred_limit`,
        severity: "error",
        reference: "Lei 6.404/76 art. 15 §2º",
        message: `Non-voting or restricted-vote preferred shares (${nonVoting}) exceed 50% of all issued shares (${allShares}).`,
        params: {
          nonVoting: nonVoting.toString(),
          total: allShares.toString(),
        },
      });
    }

    if (input.authorizedCapital && total.greaterThan(input.authorizedCapital)) {
      issues.push({
        code: `${P}.authorized_capital_exceeded`,
        severity: "error",
        reference: "Lei 6.404/76 art. 168",
        message: `Subscribed capital (${total.toFixed(
          2,
        )}) exceeds the authorized capital (${input.authorizedCapital.toFixed(
          2,
        )}); a shareholders' meeting must amend the bylaws.`,
        params: {
          subscribed: total.toFixed(2),
          authorized: input.authorizedCapital.toFixed(2),
        },
      });
    }
  }

  return issues;
}

/** Limits of the angel investment contract (LC 123/2006 art. 61-A). */
export const INVESTIMENTO_ANJO_LIMITS = {
  maxContractMonths: 84, // § 1º – contract term up to 7 years
  maxRemunerationMonths: 84, // § 4º, III – remunerated for up to 7 years
  minRedemptionLockMonths: 24, // § 7º – at least 2 years after contribution
} as const;

const isWholeMonths = (n: number) => Number.isInteger(n) && n >= 0;

export function validateInvestimentoAnjo(input: {
  instrumentId: string;
  principal: Decimal;
  /** Contract term (vigência) in months. */
  contractMonths: number;
  remunerationMonths: number;
  redemptionLockMonths: number;
  /** Company facts, when known. */
  company?: {
    entityType?: string;
    /** Simples Nacional size: ME / EPP, or OTHER when neither. */
    size?: "ME" | "EPP" | "OTHER";
  };
}): RuleIssue[] {
  const ref = "LC 123/2006 art. 61-A (redação da LC 182/2021)";
  const issues: RuleIssue[] = [];
  const error = (
    code: string,
    message: string,
    reference?: string,
    params?: Record<string, string>,
  ) =>
    issues.push({
      code: `${P}.${code}`,
      severity: "error",
      subjectId: input.instrumentId,
      message,
      ...(reference ? { reference } : {}),
      ...(params ? { params } : {}),
    });

  // Only microempresas and EPPs may take angel contributions; sociedades por
  // ações are never ME/EPP (art. 3º §4º, X).
  if (input.company?.entityType === "SA" || input.company?.size === "OTHER") {
    error(
      "anjo_requires_me_epp",
      "Angel investment contracts are only available to microenterprises and small businesses (ME/EPP); sociedades anônimas do not qualify.",
      "LC 123/2006 arts. 3º §4º X e 61-A",
    );
  }
  if (!input.principal.greaterThan(0)) {
    error(
      "anjo_principal_required",
      "The angel contribution must be greater than zero.",
    );
  }
  for (const [field, value] of [
    ["contractMonths", input.contractMonths],
    ["remunerationMonths", input.remunerationMonths],
    ["redemptionLockMonths", input.redemptionLockMonths],
  ] as const) {
    if (!isWholeMonths(value)) {
      error(
        "anjo_invalid_months",
        `${field} must be a whole number of months.`,
        undefined,
        { field, value: String(value) },
      );
    }
  }
  if (
    isWholeMonths(input.contractMonths) &&
    input.contractMonths > INVESTIMENTO_ANJO_LIMITS.maxContractMonths
  ) {
    error(
      "anjo_contract_term",
      `The participation contract may last at most ${INVESTIMENTO_ANJO_LIMITS.maxContractMonths} months (7 years).`,
      `${ref}, § 1º`,
      { months: String(input.contractMonths) },
    );
  }
  if (
    isWholeMonths(input.remunerationMonths) &&
    input.remunerationMonths > INVESTIMENTO_ANJO_LIMITS.maxRemunerationMonths
  ) {
    error(
      "anjo_remuneration_term",
      `Angel investors may be remunerated for at most ${INVESTIMENTO_ANJO_LIMITS.maxRemunerationMonths} months (7 years).`,
      `${ref}, § 4º, III`,
      { months: String(input.remunerationMonths) },
    );
  }
  if (
    isWholeMonths(input.redemptionLockMonths) &&
    input.redemptionLockMonths <
      INVESTIMENTO_ANJO_LIMITS.minRedemptionLockMonths
  ) {
    error(
      "anjo_redemption_lock",
      `Redemption may only be exercised at least ${INVESTIMENTO_ANJO_LIMITS.minRedemptionLockMonths} months after the contribution.`,
      `${ref}, § 7º`,
      { months: String(input.redemptionLockMonths) },
    );
  }
  return issues;
}
