import { Decimal } from "@/lib/captable/decimal";
import { type RuleIssue, isoDate } from "../shared/rules";

/**
 * Year-end (31/12) position statement per Brazilian-resident stakeholder,
 * in the company functional currency and in BRL, for the stakeholders'
 * IRPF ("bens e direitos") and CBE declarations.
 *
 * Positions come from the cap table engine (`positionsAsOf`); this module only
 * filters residents and totals.
 *
 * BRL values follow the IRPF rules:
 * - cost basis in BRL is the *historical* acquisition cost, each contribution
 *   converted at the PTAX of its payment date (Lei 14.754/2023 and the IRPF
 *   instructions). It is an input (`costBasisBrl`), never derived from the
 *   year-end rate, so it does not move with the exchange rate;
 * - the user-provided year-end PTAX converts only the fair value (CBE).
 */

export interface PtaxRate {
  /** BRL per one unit of the functional currency. */
  rate: Decimal;
  /** Quote date (usually the last business day of the year). */
  date: Date;
  quote: "BUY" | "SELL";
}

export interface PositionStakeholder {
  id: string;
  name: string;
  /** ISO 3166-1 alpha-2 country of tax residence. */
  taxResidence: string | null;
  /**
   * Total acquisition cost in the functional currency, when it is only known
   * per stakeholder (e.g. capital invested). Overrides the sum of holdings.
   */
  costBasis?: Decimal | null;
  /** Historical acquisition cost in BRL (sum of contributions at their PTAX). */
  costBasisBrl?: Decimal | null;
}

export interface PositionHolding {
  stakeholderId: string;
  className: string;
  /** Shares or quotas held on 31/12. */
  quantity: bigint;
  /**
   * Held on 31/12 of the previous year (IRPF shows both columns). Lines with
   * zero today but a prior-year position are kept.
   */
  priorQuantity?: bigint | null;
  /** Acquisition cost in the functional currency, when known per class. */
  costBasis?: Decimal | null;
  /** Historical acquisition cost in BRL, when known per class. */
  costBasisBrl?: Decimal | null;
}

export interface PositionReportInput {
  year: number;
  functionalCurrency: string;
  /**
   * Year-end PTAX. Used only for fair values, never for the cost basis;
   * required when fair values are requested and the currency is not BRL.
   */
  ptax?: PtaxRate | null;
  stakeholders: PositionStakeholder[];
  holdings: PositionHolding[];
  /** Optional fair value per unit (functional currency) by class name. */
  fairValuePerUnit?: Record<string, Decimal>;
}

export interface PositionReportLine {
  className: string;
  quantity: string;
  priorQuantity: string | null;
  costBasis: string | null;
  costBasisBrl: string | null;
  fairValue: string | null;
  fairValueBrl: string | null;
}

export interface PositionReportRow {
  stakeholderId: string;
  stakeholderName: string;
  lines: PositionReportLine[];
  /** Null when any holding's cost is unknown (never a silent zero). */
  totalCostBasis: string | null;
  /** Historical BRL cost; null when it was not provided. */
  totalCostBasisBrl: string | null;
}

export interface PositionReport {
  asOf: string;
  functionalCurrency: string;
  /** Year-end PTAX applied to fair values; null when not provided. */
  exchangeRate: string | null;
  exchangeRateDate: string | null;
  rows: PositionReportRow[];
  warnings: RuleIssue[];
}

export class PtaxRequiredError extends Error {
  constructor(currency: string) {
    super(`A PTAX rate is required to convert ${currency} to BRL.`);
    this.name = "PtaxRequiredError";
  }
}

const money = (d: Decimal) =>
  d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP).toFixed(2);

export function brYearEndPositionReport(
  input: PositionReportInput,
): PositionReport {
  const isBrl = input.functionalCurrency.toUpperCase() === "BRL";
  const hasPtax = !!input.ptax && input.ptax.rate.greaterThan(0);
  // The year-end PTAX only converts fair values; cost basis is historical.
  if (!isBrl && input.fairValuePerUnit && !hasPtax) {
    throw new PtaxRequiredError(input.functionalCurrency);
  }
  const rate = isBrl
    ? new Decimal(1)
    : hasPtax
      ? (input.ptax as PtaxRate).rate
      : null;
  const asOf = new Date(Date.UTC(input.year, 11, 31));
  const warnings: RuleIssue[] = [];

  if (!isBrl && input.ptax) {
    const d = input.ptax.date;
    const inDecember =
      d.getUTCFullYear() === input.year && d.getUTCMonth() === 11;
    if (!inDecember) {
      warnings.push({
        code: "br.ptax_date_outside_year_end",
        severity: "warning",
        message: `PTAX date ${isoDate(d)} is not in December ${
          input.year
        }; use the rate for the last business day of the year.`,
        params: { date: isoDate(d), year: String(input.year) },
      });
    }
  }

  const holdingsOf = (id: string) =>
    input.holdings.filter(
      (h) =>
        h.stakeholderId === id &&
        (h.quantity > 0n || (h.priorQuantity ?? 0n) > 0n),
    );

  const residents = input.stakeholders.filter(
    (s) => s.taxResidence?.toUpperCase() === "BR",
  );
  // Only holders matter: someone with no position is not "excluded".
  const unknown = input.stakeholders.filter(
    (s) => !s.taxResidence && holdingsOf(s.id).length > 0,
  );
  for (const s of unknown) {
    warnings.push({
      code: "br.tax_residence_unknown",
      severity: "warning",
      subjectId: s.id,
      message: `${s.name} has no tax residence and was excluded from the report.`,
      params: { name: s.name },
    });
  }

  const rows: PositionReportRow[] = [];
  for (const s of residents) {
    const holdings = holdingsOf(s.id);
    if (holdings.length === 0) continue;

    // Totals are only reported when every component is known: a missing
    // cost must never become a silent 0.00 in an IRPF statement.
    let total: Decimal | null = new Decimal(0);
    let totalBrl: Decimal | null = new Decimal(0);
    const lines: PositionReportLine[] = [];
    for (const h of holdings) {
      const cost = h.costBasis ?? null;
      // A fully disposed line (only a prior-year position) adds nothing to
      // today's cost, so a missing cost there must not null the total.
      const disposed = h.quantity === 0n;
      if (!disposed) total = cost && total ? total.plus(cost) : null;
      // In BRL companies the functional-currency cost already is the BRL cost.
      const costBrl = isBrl ? cost : h.costBasisBrl ?? null;
      if (!disposed) {
        totalBrl = costBrl && totalBrl ? totalBrl.plus(costBrl) : null;
      }
      const fvUnit = input.fairValuePerUnit?.[h.className];
      const fv = fvUnit ? fvUnit.times(h.quantity.toString()) : null;
      lines.push({
        className: h.className,
        quantity: h.quantity.toString(),
        priorQuantity:
          h.priorQuantity === undefined || h.priorQuantity === null
            ? null
            : h.priorQuantity.toString(),
        costBasis: cost ? money(cost) : null,
        costBasisBrl: costBrl ? money(costBrl) : null,
        fairValue: fv ? money(fv) : null,
        fairValueBrl: fv && rate ? money(fv.times(rate)) : null,
      });
    }

    if (s.costBasis) total = s.costBasis;
    if (isBrl) totalBrl = total;
    else if (s.costBasisBrl) totalBrl = s.costBasisBrl;

    if (total === null) {
      warnings.push({
        code: "br.cost_basis_missing",
        severity: "warning",
        subjectId: s.id,
        message: `${s.name}: acquisition cost is unknown for at least one holding (e.g. received by transfer or conversion); enter it before filing.`,
        params: { name: s.name },
      });
    } else if (totalBrl === null) {
      warnings.push({
        code: "br.historical_brl_cost_missing",
        severity: "warning",
        subjectId: s.id,
        reference: "Lei 14.754/2023",
        message: `${s.name}: historical acquisition cost in BRL is unknown; IRPF requires each contribution converted at the PTAX of its payment date.`,
        params: { name: s.name },
      });
    }

    rows.push({
      stakeholderId: s.id,
      stakeholderName: s.name,
      lines,
      totalCostBasis: total ? money(total) : null,
      totalCostBasisBrl: total && totalBrl ? money(totalBrl) : null,
    });
  }

  rows.sort((a, b) => a.stakeholderName.localeCompare(b.stakeholderName));

  return {
    asOf: isoDate(asOf),
    functionalCurrency: input.functionalCurrency.toUpperCase(),
    exchangeRate: rate ? rate.toString() : null,
    exchangeRateDate:
      !isBrl && hasPtax && input.ptax ? isoDate(input.ptax.date) : null,
    rows,
    warnings,
  };
}
