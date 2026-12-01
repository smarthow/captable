import { Decimal } from "../shared/decimal";
import { type RuleIssue, isoDate } from "../shared/rules";

/**
 * Year-end (31/12) position statement per Brazilian-resident stakeholder,
 * in the company functional currency and in BRL, for the stakeholders'
 * IRPF ("bens e direitos") and CBE declarations.
 *
 * Positions come from the cap table engine (`positionsAsOf`); this module only
 * filters residents, converts with the user-provided PTAX rate and totals.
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
}

export interface PositionHolding {
  stakeholderId: string;
  className: string;
  /** Shares or quotas held on 31/12. */
  quantity: bigint;
  /** Acquisition cost in the functional currency, when known per class. */
  costBasis?: Decimal | null;
}

export interface PositionReportInput {
  year: number;
  functionalCurrency: string;
  /** Required when the functional currency is not BRL. */
  ptax?: PtaxRate | null;
  stakeholders: PositionStakeholder[];
  holdings: PositionHolding[];
  /** Optional fair value per unit (functional currency) by class name. */
  fairValuePerUnit?: Record<string, Decimal>;
}

export interface PositionReportLine {
  className: string;
  quantity: string;
  costBasis: string | null;
  costBasisBrl: string | null;
  fairValue: string | null;
  fairValueBrl: string | null;
}

export interface PositionReportRow {
  stakeholderId: string;
  stakeholderName: string;
  lines: PositionReportLine[];
  totalCostBasis: string;
  totalCostBasisBrl: string;
}

export interface PositionReport {
  asOf: string;
  functionalCurrency: string;
  exchangeRate: string;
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
  if (!isBrl && (!input.ptax || !input.ptax.rate.greaterThan(0))) {
    throw new PtaxRequiredError(input.functionalCurrency);
  }
  const rate = isBrl ? new Decimal(1) : (input.ptax as PtaxRate).rate;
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

  const residents = input.stakeholders.filter(
    (s) => s.taxResidence?.toUpperCase() === "BR",
  );
  const unknown = input.stakeholders.filter((s) => !s.taxResidence);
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
    const holdings = input.holdings.filter(
      (h) => h.stakeholderId === s.id && h.quantity > 0n,
    );
    if (holdings.length === 0) continue;

    let total = new Decimal(0);
    const lines = holdings.map((h) => {
      const cost = h.costBasis ?? null;
      if (cost) total = total.plus(cost);
      const fvUnit = input.fairValuePerUnit?.[h.className];
      const fv = fvUnit ? fvUnit.times(h.quantity.toString()) : null;
      return {
        className: h.className,
        quantity: h.quantity.toString(),
        costBasis: cost ? money(cost) : null,
        costBasisBrl: cost ? money(cost.times(rate)) : null,
        fairValue: fv ? money(fv) : null,
        fairValueBrl: fv ? money(fv.times(rate)) : null,
      };
    });

    if (s.costBasis) total = s.costBasis;
    rows.push({
      stakeholderId: s.id,
      stakeholderName: s.name,
      lines,
      totalCostBasis: money(total),
      totalCostBasisBrl: money(total.times(rate)),
    });
  }

  rows.sort((a, b) => a.stakeholderName.localeCompare(b.stakeholderName));

  return {
    asOf: isoDate(asOf),
    functionalCurrency: input.functionalCurrency.toUpperCase(),
    exchangeRate: rate.toString(),
    exchangeRateDate: isBrl || !input.ptax ? null : isoDate(input.ptax.date),
    rows,
    warnings,
  };
}
