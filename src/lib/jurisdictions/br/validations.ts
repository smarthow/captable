import { Decimal } from "../shared/decimal";
import type { RuleIssue } from "../shared/rules";

const P = "br";
const ZERO = new Decimal(0);

export interface CapitalClass {
  classId: string;
  name: string;
  classType: "COMMON" | "PREFERRED";
  /** Preferred shares/quotas without voting rights. */
  votingRights: boolean;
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
      .filter((c) => c.classType === "PREFERRED" && !c.votingRights)
      .reduce((s, c) => s + c.subscribed, 0n);
    // Non-voting (or restricted-vote) preferred shares ≤ 50% of all shares.
    if (allShares > 0n && nonVoting * 2n > allShares) {
      issues.push({
        code: `${P}.non_voting_preferred_limit`,
        severity: "error",
        reference: "Lei 6.404/76 art. 15 §2º",
        message: `Non-voting preferred shares (${nonVoting}) exceed 50% of all issued shares (${allShares}).`,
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
  maxRemunerationMonths: 84, // § 4º, III – up to 7 years
  minRedemptionLockMonths: 24, // § 7º – at least 2 years after contribution
} as const;

export function validateInvestimentoAnjo(input: {
  instrumentId: string;
  principal: Decimal;
  remunerationMonths: number;
  redemptionLockMonths: number;
}): RuleIssue[] {
  const ref = "LC 123/2006 art. 61-A (redação da LC 182/2021)";
  const issues: RuleIssue[] = [];
  if (!input.principal.greaterThan(0)) {
    issues.push({
      code: `${P}.anjo_principal_required`,
      severity: "error",
      subjectId: input.instrumentId,
      message: "The angel contribution must be greater than zero.",
    });
  }
  if (
    input.remunerationMonths > INVESTIMENTO_ANJO_LIMITS.maxRemunerationMonths
  ) {
    issues.push({
      code: `${P}.anjo_remuneration_term`,
      severity: "error",
      subjectId: input.instrumentId,
      reference: `${ref}, § 4º, III`,
      message: `Angel investors may be remunerated for at most ${INVESTIMENTO_ANJO_LIMITS.maxRemunerationMonths} months (7 years).`,
      params: { months: String(input.remunerationMonths) },
    });
  }
  if (
    input.redemptionLockMonths <
    INVESTIMENTO_ANJO_LIMITS.minRedemptionLockMonths
  ) {
    issues.push({
      code: `${P}.anjo_redemption_lock`,
      severity: "error",
      subjectId: input.instrumentId,
      reference: `${ref}, § 7º`,
      message: `Redemption may only be exercised at least ${INVESTIMENTO_ANJO_LIMITS.minRedemptionLockMonths} months after the contribution.`,
      params: { months: String(input.redemptionLockMonths) },
    });
  }
  return issues;
}
