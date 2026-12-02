import { Decimal } from "@/lib/captable/decimal";
import type { ReportLedgerEntry } from "@/lib/reports/data-source";
import type {
  AnyReportDefinition,
  DecimalLike,
  ReportDefinition,
} from "@/lib/reports/types";
import { z } from "zod";
import { isoDate } from "../shared/rules";
import { type PtaxRate, brYearEndPositionReport } from "./position-report";

const toDecimal = (v: DecimalLike) => new Decimal(v.toFixed());

/** Accepts "5.4321", "5,4321" and "1.234,56" (pt-BR thousands separator). */
const normalizeDecimal = (v: string) =>
  v.includes(",") ? v.replace(/\./g, "").replace(",", ".") : v;

const positionParams = z.object({
  year: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "Year must have four digits")
    .refine((v) => Number(v) >= 1900, "Year must be 1900 or later")
    .optional(),
  ptaxRate: z
    .string()
    .trim()
    .transform(normalizeDecimal)
    .refine((v) => /^\d+(\.\d+)?$/.test(v), "Must be a decimal number")
    .refine((v) => new Decimal(v).greaterThan(0), "Must be greater than zero")
    .optional(),
  ptaxDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .refine((v) => {
      const d = new Date(`${v}T00:00:00Z`);
      return !Number.isNaN(d.getTime()) && isoDate(d) === v;
    }, "Not a valid date")
    .optional(),
});

/**
 * The engine's `capitalInvested` is cumulative cash paid for share
 * issuances; it is never reduced by transfers out, repurchases or
 * cancellations and ignores shares received by transfer or conversion. It is
 * only a valid acquisition cost when the holder's whole history is cash
 * issuances (option grants aside). Ledger entries carry names, so ambiguous
 * names are not trusted either.
 */
export function holdersWithCashOnlyHistory(
  ledger: readonly ReportLedgerEntry[],
  names: readonly string[],
): Set<string> {
  const counts = new Map<string, number>();
  for (const n of names) counts.set(n, (counts.get(n) ?? 0) + 1);
  const trusted = new Set<string>();
  for (const [name, count] of counts) {
    if (count !== 1) continue;
    const entries = ledger.filter(
      (e) => e.fromStakeholderName === name || e.toStakeholderName === name,
    );
    const cashIssuance = (e: ReportLedgerEntry) =>
      e.type === "ISSUANCE" &&
      e.securityKind === "SHARE" &&
      e.toStakeholderName === name &&
      !e.reversalOfId &&
      !!e.amount &&
      new Decimal(e.amount.toFixed()).greaterThan(0);
    const optionGrant = (e: ReportLedgerEntry) =>
      e.type === "ISSUANCE" &&
      e.securityKind === "OPTION" &&
      e.toStakeholderName === name &&
      !e.reversalOfId;
    if (
      entries.some(cashIssuance) &&
      entries.every((e) => cashIssuance(e) || optionGrant(e))
    ) {
      trusted.add(name);
    }
  }
  return trusted;
}

type PositionParams = z.output<typeof positionParams>;

export const yearEndPositionReport: ReportDefinition<PositionParams> = {
  id: "br.year-end-position",
  title: "Posição em 31/12 – residentes no Brasil",
  description:
    "Year-end position of each Brazil-resident stakeholder with acquisition cost in the functional currency and historical cost in BRL, for IRPF and CBE declarations.",
  category: "tax",
  formats: ["pdf", "csv", "xlsx"],
  params: positionParams,
  fields: [
    { name: "year", label: "Year", kind: "text" },
    {
      name: "ptaxRate",
      label: "PTAX rate (BRL per unit of functional currency)",
      kind: "decimal",
      currency: "BRL",
      help: "Reference only (fair values); the BRL cost basis is historical. Leave empty to use the quote on file for 31/12.",
    },
    { name: "ptaxDate", label: "PTAX quote date", kind: "date" },
  ],
  async build(ctx, params) {
    const year = params.year
      ? Number(params.year)
      : ctx.asOf.getUTCFullYear() - 1;
    // As-of convention: end of day 31/12 (UTC).
    const yearEnd = new Date(Date.UTC(year, 11, 31, 23, 59, 59, 999));
    const currency = ctx.company.functionalCurrency.toUpperCase();

    let ptax: PtaxRate | null = null;
    if (currency !== "BRL") {
      if (params.ptaxRate) {
        ptax = {
          rate: new Decimal(params.ptaxRate),
          date: params.ptaxDate
            ? new Date(`${params.ptaxDate}T00:00:00Z`)
            : new Date(Date.UTC(year, 11, 31)),
          quote: "SELL",
        };
      } else {
        const fx = await ctx.data.fxRate({
          from: currency,
          to: "BRL",
          date: yearEnd,
          source: "PTAX",
        });
        if (fx)
          ptax = { rate: toDecimal(fx.rate), date: fx.date, quote: "SELL" };
      }
    }

    const [stakeholders, capTable, ledger] = await Promise.all([
      ctx.data.stakeholders(),
      ctx.data.capTable({ asOf: yearEnd, view: "outstanding" }),
      ctx.data.ledger({ asOf: yearEnd }),
    ]);
    const cashOnly = holdersWithCashOnlyHistory(
      ledger,
      stakeholders.map((s) => s.name),
    );
    const classNames = new Map(
      capTable.shareClasses.map((c) => [c.id, c.name]),
    );
    const invested = new Map(
      capTable.holdings.map((h) => [
        h.stakeholderId,
        toDecimal(h.capitalInvested),
      ]),
    );

    const report = brYearEndPositionReport({
      year,
      functionalCurrency: currency,
      ptax,
      stakeholders: stakeholders.map((s) => ({
        id: s.id,
        name: s.name,
        taxResidence: s.country,
        // Unknown (null → warning) unless capital invested really is the
        // cost: never R$ 0,00, never the full cost after a partial sale.
        costBasis:
          cashOnly.has(s.name) && invested.get(s.id)?.greaterThan(0)
            ? invested.get(s.id)
            : null,
      })),
      holdings: capTable.holdings.flatMap((h) =>
        Object.entries(h.sharesByClassId).map(([classId, quantity]) => ({
          stakeholderId: h.stakeholderId,
          className: classNames.get(classId) ?? classId,
          quantity,
        })),
      ),
    });

    const money = (v: string | null) => (v === null ? null : new Decimal(v));

    return {
      title: `Posição em 31/12/${year} – residentes no Brasil`,
      companyName: ctx.company.name,
      generatedAt: ctx.generatedAt,
      asOf: yearEnd,
      summary: [
        { label: "Functional currency", value: report.functionalCurrency },
        {
          label: "Year-end PTAX (reference)",
          value:
            report.exchangeRate === null
              ? "—"
              : report.exchangeRateDate
                ? `${report.exchangeRate} (${report.exchangeRateDate})`
                : report.exchangeRate,
        },
      ],
      tables: [
        {
          title: "Holdings",
          columns: [
            { key: "holder", header: "Stakeholder", type: "text" },
            { key: "className", header: "Class", type: "text" },
            { key: "quantity", header: "Quantity", type: "shares" },
          ],
          rows: report.rows.flatMap((r) =>
            r.lines.map((l) => ({
              holder: r.stakeholderName,
              className: l.className,
              quantity: BigInt(l.quantity),
            })),
          ),
        },
        {
          title: "Cost basis",
          columns: [
            { key: "holder", header: "Stakeholder", type: "text" },
            {
              key: "cost",
              header: `Cost (${report.functionalCurrency})`,
              type: "money",
              currency: report.functionalCurrency,
            },
            {
              key: "costBrl",
              header: "Historical cost (BRL)",
              type: "money",
              currency: "BRL",
            },
          ],
          rows: report.rows.map((r) => ({
            holder: r.stakeholderName,
            cost: money(r.totalCostBasis),
            costBrl: money(r.totalCostBasisBrl),
          })),
        },
      ],
      notes: [
        "Only stakeholders whose country of tax residence is Brazil are included.",
        `Positions as of ${isoDate(
          yearEnd,
        )}; cost basis is the cash paid for issuances, used only when the holder has no transfers, sales, repurchases, cancellations or conversions. Other costs are left blank and must be entered.`,
        "IRPF (bens e direitos) uses the historical BRL cost: each contribution converted at the PTAX of its payment date (Lei 14.754/2023). It is never converted at the year-end rate.",
        ...report.warnings.map((w) => w.message),
      ],
    };
  },
};

export const brReports: readonly AnyReportDefinition[] = [
  yearEndPositionReport,
];
