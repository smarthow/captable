import type { Decimal } from "@/lib/captable/decimal";
import {
  type RuleIssue,
  addMonths,
  compareDates,
  isoDate,
} from "../shared/rules";

const P = "us-de";

// ---------------------------------------------------------------------------
// Authorized shares per class
// ---------------------------------------------------------------------------

export interface ClassCapacity {
  classId: string;
  name: string;
  authorizedShares: bigint;
  /** Shares issued and outstanding in this class. */
  issuedShares: bigint;
  /**
   * Shares reserved for issuance in this class: unallocated pool plus
   * outstanding options/RSUs/warrants that settle in this class.
   */
  reservedShares: bigint;
  /**
   * Shares of this class required to convert other instruments as-converted
   * (preferred stock into common, SAFEs/notes into the next class, ...).
   */
  asConvertedShares: bigint;
  /** Shares about to be issued or reserved by the pending action. */
  pendingShares?: bigint;
}

/**
 * Delaware corporations may only issue shares authorized in the certificate
 * of incorporation (8 Del. C. § 102(a)(4), § 161). Reserved pool shares and
 * shares needed for conversion must also fit within the authorized amount.
 */
export function validateAuthorizedShares(
  classes: ClassCapacity[],
): RuleIssue[] {
  const issues: RuleIssue[] = [];
  for (const c of classes) {
    const required =
      c.issuedShares +
      c.reservedShares +
      c.asConvertedShares +
      (c.pendingShares ?? 0n);
    if (required > c.authorizedShares) {
      issues.push({
        code: `${P}.authorized_shares_exceeded`,
        severity: "error",
        subjectId: c.classId,
        reference: "8 Del. C. § 161",
        message: `${c.name}: issued, reserved and as-converted shares (${required}) exceed the ${c.authorizedShares} authorized shares. Amend the certificate of incorporation before issuing.`,
        params: {
          className: c.name,
          required: required.toString(),
          authorized: c.authorizedShares.toString(),
          shortfall: (required - c.authorizedShares).toString(),
        },
      });
    }
  }
  return issues;
}

// ---------------------------------------------------------------------------
// Par value
// ---------------------------------------------------------------------------

/** Maximum decimal places accepted for par value (e.g. $0.00000001). */
export const MAX_PAR_VALUE_DECIMALS = 8;

export function validateParValue(input: {
  classId: string;
  name: string;
  parValue: Decimal | null;
  /** Price per share of a pending issuance, if any. */
  issuePricePerShare?: Decimal;
}): RuleIssue[] {
  const issues: RuleIssue[] = [];
  const par = input.parValue;
  if (par === null) return issues; // no-par stock is allowed in Delaware

  if (par.isNegative()) {
    issues.push({
      code: `${P}.par_value_negative`,
      severity: "error",
      subjectId: input.classId,
      message: `${input.name}: par value cannot be negative.`,
      params: { className: input.name },
    });
    return issues;
  }

  if (par.decimalPlaces() > MAX_PAR_VALUE_DECIMALS) {
    issues.push({
      code: `${P}.par_value_precision`,
      severity: "error",
      subjectId: input.classId,
      message: `${
        input.name
      }: par value ${par.toString()} has more than ${MAX_PAR_VALUE_DECIMALS} decimal places.`,
      params: {
        className: input.name,
        parValue: par.toString(),
        maxDecimals: String(MAX_PAR_VALUE_DECIMALS),
      },
    });
  }

  if (input.issuePricePerShare?.lessThan(par)) {
    issues.push({
      code: `${P}.issue_price_below_par`,
      severity: "error",
      subjectId: input.classId,
      reference: "8 Del. C. § 153(a)",
      message: `${
        input.name
      }: shares with par value cannot be issued for less than par (${par.toString()}).`,
      params: {
        className: input.name,
        parValue: par.toString(),
        price: input.issuePricePerShare.toString(),
      },
    });
  }

  return issues;
}

// ---------------------------------------------------------------------------
// Preferred stock requires an amended & restated charter
// ---------------------------------------------------------------------------

export interface CharterInfo {
  /** Whether an amended & restated certificate of incorporation is filed. */
  amendedAndRestated: boolean;
  effectiveDate: Date | null;
  /** Share class ids authorized by the charter. */
  authorizedClassIds: string[];
}

export function validatePreferredRequiresRestatedCharter(input: {
  classId: string;
  name: string;
  classType: "COMMON" | "PREFERRED";
  issueDate: Date;
  charter: CharterInfo | null;
}): RuleIssue[] {
  if (input.classType !== "PREFERRED") return [];
  const c = input.charter;
  const ok =
    c?.amendedAndRestated === true &&
    c.effectiveDate !== null &&
    compareDates(c.effectiveDate, input.issueDate) <= 0 &&
    c.authorizedClassIds.includes(input.classId);
  if (ok) return [];
  return [
    {
      code: `${P}.preferred_requires_restated_charter`,
      severity: "error",
      subjectId: input.classId,
      reference: "8 Del. C. §§ 102(a)(4), 151, 242, 245",
      message: `${
        input.name
      }: preferred stock must be authorized by an amended and restated certificate of incorporation effective on or before ${isoDate(
        input.issueDate,
      )}.`,
      params: { className: input.name, issueDate: isoDate(input.issueDate) },
    },
  ];
}

// ---------------------------------------------------------------------------
// Option exercise price vs 409A
// ---------------------------------------------------------------------------

export interface Valuation409A {
  id: string;
  fmvPerShare: Decimal;
  effectiveDate: Date;
  /** Defaults to 12 months after the effective date. */
  expiresAt?: Date | null;
}

/** Safe-harbor reliance period commonly applied to 409A reports. */
export const VALUATION_409A_VALIDITY_MONTHS = 12;

export function valuationExpiry(v: Valuation409A): Date {
  return (
    v.expiresAt ?? addMonths(v.effectiveDate, VALUATION_409A_VALIDITY_MONTHS)
  );
}

/**
 * Picks the most recent valuation effective on or before `asOf`.
 */
export function currentValuation(
  valuations: Valuation409A[],
  asOf: Date,
): Valuation409A | null {
  return (
    valuations
      .filter((v) => compareDates(v.effectiveDate, asOf) <= 0)
      .sort((a, b) => compareDates(b.effectiveDate, a.effectiveDate))[0] ?? null
  );
}

export function validateOptionExercisePrice(input: {
  grantId: string;
  grantDate: Date;
  exercisePrice: Decimal;
  valuations: Valuation409A[];
  /** ISOs granted to 10%+ holders need 110% of FMV (IRC § 422(c)(5)). */
  isoToTenPercentHolder?: boolean;
}): RuleIssue[] {
  const v = currentValuation(input.valuations, input.grantDate);
  if (!v) {
    return [
      {
        code: `${P}.409a_missing`,
        severity: "error",
        subjectId: input.grantId,
        reference: "IRC § 409A; Treas. Reg. § 1.409A-1(b)(5)(iv)(B)",
        message: `No 409A valuation is effective on the grant date ${isoDate(
          input.grantDate,
        )}.`,
        params: { grantDate: isoDate(input.grantDate) },
      },
    ];
  }

  const issues: RuleIssue[] = [];
  const expiry = valuationExpiry(v);
  if (compareDates(input.grantDate, expiry) >= 0) {
    issues.push({
      code: `${P}.409a_expired`,
      severity: "error",
      subjectId: input.grantId,
      reference: "Treas. Reg. § 1.409A-1(b)(5)(iv)(B)(2)",
      message: `The 409A valuation from ${isoDate(
        v.effectiveDate,
      )} expired on ${isoDate(
        expiry,
      )}; obtain a new valuation before granting.`,
      params: {
        valuationDate: isoDate(v.effectiveDate),
        expiresAt: isoDate(expiry),
      },
    });
  }

  const minimum = input.isoToTenPercentHolder
    ? v.fmvPerShare.times("1.1")
    : v.fmvPerShare;
  if (input.exercisePrice.lessThan(minimum)) {
    issues.push({
      code: `${P}.exercise_price_below_fmv`,
      severity: "error",
      subjectId: input.grantId,
      reference: input.isoToTenPercentHolder ? "IRC § 422(c)(5)" : "IRC § 409A",
      message: `Exercise price ${input.exercisePrice.toString()} is below the minimum of ${minimum.toString()} per share (409A FMV ${v.fmvPerShare.toString()}).`,
      params: {
        exercisePrice: input.exercisePrice.toString(),
        minimum: minimum.toString(),
        fmv: v.fmvPerShare.toString(),
      },
    });
  }
  return issues;
}
