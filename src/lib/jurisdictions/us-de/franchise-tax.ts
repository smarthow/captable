import { Decimal } from "@/lib/captable/decimal";

/**
 * Delaware franchise tax estimator for corporations.
 *
 * Delaware computes the tax under two methods and the company pays the lower
 * one. The schedule below reflects the rates published by the Delaware
 * Division of Corporations (effective for tax years 2018+). It is an estimate:
 * the official return remains the source of truth.
 *
 * Reference: 8 Del. C. § 503.
 */
export const DE_FRANCHISE_TAX_SCHEDULE = {
  /** Authorized Shares method. */
  authorizedShares: {
    upTo5000: new Decimal(175),
    upTo10000: new Decimal(250),
    perAdditional10000: new Decimal(85),
  },
  /** Assumed Par Value Capital method. */
  apvc: {
    perMillionOrPortion: new Decimal(400),
    minimum: new Decimal(400),
    /** Assumed par is carried to six decimal places. */
    assumedParDecimals: 6,
  },
  maximum: new Decimal(200_000),
  largeCorporateFilerTax: new Decimal(250_000),
  annualReportFee: new Decimal(50),
} as const;

export interface FranchiseTaxShareClass {
  name: string;
  authorizedShares: bigint;
  /** Stated par value per share; `null` or zero for no-par stock. */
  parValue: Decimal | null;
}

export interface FranchiseTaxInput {
  shareClasses: FranchiseTaxShareClass[];
  /** Total issued shares of all classes at fiscal year end. */
  issuedShares: bigint;
  /** Total gross assets (Form 1120, Schedule L) at fiscal year end, in USD. */
  totalGrossAssets: Decimal;
  /** Large Corporate Filers pay a flat amount instead. */
  largeCorporateFiler?: boolean;
}

export interface AuthorizedSharesMethodResult {
  method: "AUTHORIZED_SHARES";
  totalAuthorizedShares: bigint;
  tax: Decimal;
}

export interface ApvcClassLine {
  name: string;
  authorizedShares: bigint;
  /** Value per share used for this class (max of assumed and stated par). */
  appliedPar: Decimal;
  value: Decimal;
}

export type ApvcMethodResult =
  | {
      method: "ASSUMED_PAR_VALUE_CAPITAL";
      available: true;
      assumedPar: Decimal;
      assumedParValueCapital: Decimal;
      lines: ApvcClassLine[];
      tax: Decimal;
    }
  | {
      method: "ASSUMED_PAR_VALUE_CAPITAL";
      available: false;
      reason: "NO_ISSUED_SHARES";
    };

export interface FranchiseTaxEstimate {
  authorizedShares: AuthorizedSharesMethodResult;
  assumedParValueCapital: ApvcMethodResult;
  recommendedMethod: "AUTHORIZED_SHARES" | "ASSUMED_PAR_VALUE_CAPITAL";
  franchiseTax: Decimal;
  annualReportFee: Decimal;
  totalDue: Decimal;
}

const ZERO = new Decimal(0);

function cap(tax: Decimal): Decimal {
  return Decimal.min(tax, DE_FRANCHISE_TAX_SCHEDULE.maximum);
}

export function authorizedSharesMethod(
  shareClasses: FranchiseTaxShareClass[],
): AuthorizedSharesMethodResult {
  const s = DE_FRANCHISE_TAX_SCHEDULE.authorizedShares;
  const total = shareClasses.reduce((sum, c) => sum + c.authorizedShares, 0n);

  let tax: Decimal;
  if (total <= 5_000n) {
    tax = s.upTo5000;
  } else if (total <= 10_000n) {
    tax = s.upTo10000;
  } else {
    const extra = total - 10_000n;
    // "each additional 10,000 shares or portion thereof"
    const blocks = (extra + 9_999n) / 10_000n;
    tax = s.upTo10000.plus(s.perAdditional10000.times(blocks.toString()));
  }

  return {
    method: "AUTHORIZED_SHARES",
    totalAuthorizedShares: total,
    tax: cap(tax),
  };
}

export function assumedParValueCapitalMethod(
  input: Pick<
    FranchiseTaxInput,
    "shareClasses" | "issuedShares" | "totalGrossAssets"
  >,
): ApvcMethodResult {
  const s = DE_FRANCHISE_TAX_SCHEDULE.apvc;
  if (input.issuedShares <= 0n) {
    return {
      method: "ASSUMED_PAR_VALUE_CAPITAL",
      available: false,
      reason: "NO_ISSUED_SHARES",
    };
  }

  const assumedPar = input.totalGrossAssets
    .dividedBy(input.issuedShares.toString())
    .toDecimalPlaces(s.assumedParDecimals, Decimal.ROUND_HALF_UP);

  const lines: ApvcClassLine[] = input.shareClasses.map((c) => {
    const stated = c.parValue ?? ZERO;
    // No-par stock and classes whose stated par is below the assumed par
    // are valued at the assumed par; otherwise the stated par applies.
    const appliedPar = stated.isZero()
      ? assumedPar
      : Decimal.max(assumedPar, stated);
    return {
      name: c.name,
      authorizedShares: c.authorizedShares,
      appliedPar,
      value: appliedPar.times(c.authorizedShares.toString()),
    };
  });

  const apvc = lines.reduce((sum, l) => sum.plus(l.value), ZERO);
  const millions = apvc.dividedBy(1_000_000).ceil();
  const tax = cap(
    Decimal.max(s.minimum, s.perMillionOrPortion.times(millions)),
  );

  return {
    method: "ASSUMED_PAR_VALUE_CAPITAL",
    available: true,
    assumedPar,
    assumedParValueCapital: apvc,
    lines,
    tax,
  };
}

export function estimateDelawareFranchiseTax(
  input: FranchiseTaxInput,
): FranchiseTaxEstimate {
  const byShares = authorizedSharesMethod(input.shareClasses);
  const byApvc = assumedParValueCapitalMethod(input);
  const fee = DE_FRANCHISE_TAX_SCHEDULE.annualReportFee;

  const useApvc = byApvc.available && byApvc.tax.lessThan(byShares.tax);
  let franchiseTax = useApvc && byApvc.available ? byApvc.tax : byShares.tax;
  if (input.largeCorporateFiler) {
    franchiseTax = DE_FRANCHISE_TAX_SCHEDULE.largeCorporateFilerTax;
  }

  return {
    authorizedShares: byShares,
    assumedParValueCapital: byApvc,
    recommendedMethod: useApvc
      ? "ASSUMED_PAR_VALUE_CAPITAL"
      : "AUTHORIZED_SHARES",
    franchiseTax,
    annualReportFee: fee,
    totalDue: franchiseTax.plus(fee),
  };
}
