import { Decimal } from "@/lib/captable/decimal";
import type {
  AnyReportDefinition,
  DecimalLike,
  ReportDefinition,
} from "@/lib/reports/types";
import { z } from "zod";
import { isoDate } from "../shared/rules";
import { type PtaxRate, brYearEndPositionReport } from "./position-report";

const toDecimal = (v: DecimalLike) => new Decimal(v.toFixed());

const positionParams = z.object({
  year: z
    .string()
    .trim()
    .regex(/^\d{4}$/, "Year must have four digits")
    .optional(),
  ptaxRate: z
    .string()
    .trim()
    .regex(/^\d+(\.\d+)?$/, "Must be a positive decimal number")
    .optional(),
  ptaxDate: z
    .string()
    .trim()
    .regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD")
    .optional(),
});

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
    const yearEnd = new Date(Date.UTC(year, 11, 31));
    const currency = ctx.company.functionalCurrency.toUpperCase();

    let ptax: PtaxRate | null = null;
    if (currency !== "BRL") {
      if (params.ptaxRate) {
        ptax = {
          rate: new Decimal(params.ptaxRate),
          date: params.ptaxDate
            ? new Date(`${params.ptaxDate}T00:00:00Z`)
            : yearEnd,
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

    const [stakeholders, capTable] = await Promise.all([
      ctx.data.stakeholders(),
      ctx.data.capTable({ asOf: yearEnd, view: "outstanding" }),
    ]);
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
        // Zero invested cash (e.g. units received by transfer or conversion)
        // means the cost is unknown, never R$ 0,00.
        costBasis: invested.get(s.id)?.greaterThan(0)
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
        )}; cost basis is the cash paid for issuances. Holdings received by transfer or conversion have no recorded cost and are left blank.`,
        "IRPF (bens e direitos) uses the historical BRL cost: each contribution converted at the PTAX of its payment date (Lei 14.754/2023). It is never converted at the year-end rate.",
        ...report.warnings.map((w) => w.message),
      ],
    };
  },
};

export const brReports: readonly AnyReportDefinition[] = [
  yearEndPositionReport,
];
