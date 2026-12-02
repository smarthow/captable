import type { ReportCapTable } from "../data-source";
import type {
  ReportColumn,
  ReportDefinition,
  ReportRow,
  ReportTable,
} from "../types";
import {
  VIEW_FIELD,
  VIEW_LABEL,
  type ViewParams,
  capTableNotes,
  fmtMoney,
  fmtShares,
  sumDecimal,
  viewParams,
} from "./shared";

const POOL_LABEL = "Equity plan pool (available)";

const summaryBlock = (capTable: ReportCapTable, locale: string) => [
  { label: "View", value: VIEW_LABEL[capTable.view] },
  {
    label: `${VIEW_LABEL[capTable.view]} shares`,
    value: fmtShares(capTable.totalShares, locale),
  },
  {
    label: "Capital invested",
    value: fmtMoney(capTable.totalCapitalInvested, capTable.currency, locale),
  },
  { label: "Stakeholders", value: String(capTable.holdings.length) },
];

/** Percent total = holdings + pool, summed exactly (no float rounding). */
const totalPercent = (capTable: ReportCapTable) =>
  sumDecimal([
    ...capTable.holdings.map((h) => h.percent),
    ...(capTable.poolAvailable > 0n ? [capTable.poolPercent] : []),
  ]);

const holdingsTable = (capTable: ReportCapTable): ReportTable => {
  const fd = capTable.view === "fully-diluted";
  const columns: ReportColumn[] = [
    { key: "name", header: "Stakeholder", type: "text" },
    { key: "shares", header: "Shares", type: "shares" },
    ...(fd
      ? ([
          { key: "options", header: "Options & warrants", type: "shares" },
          {
            key: "asConverted",
            header: "Convertibles (as-converted)",
            type: "shares",
          },
        ] as ReportColumn[])
      : []),
    {
      key: "total",
      header: fd ? "Fully diluted" : "Outstanding",
      type: "shares",
    },
    { key: "percent", header: "Ownership %", type: "percent", decimals: 4 },
    {
      key: "invested",
      header: "Capital invested",
      type: "money",
      currency: capTable.currency,
    },
  ];

  const rows: ReportRow[] = capTable.holdings.map((h) => {
    const shares = Object.values(h.sharesByClassId).reduce((a, b) => a + b, 0n);
    return {
      name: h.stakeholderName,
      shares,
      options: h.options,
      asConverted: h.asConverted,
      total: h.total,
      percent: h.percent,
      invested: h.capitalInvested,
    };
  });

  if (fd && capTable.poolAvailable > 0n) {
    rows.push({
      name: POOL_LABEL,
      shares: 0n,
      options: 0n,
      asConverted: 0n,
      total: capTable.poolAvailable,
      percent: capTable.poolPercent,
      invested: null,
    });
  }

  const sum = (key: "shares" | "options" | "asConverted") =>
    rows.reduce((acc, r) => acc + ((r[key] as bigint | undefined) ?? 0n), 0n);

  return {
    title: "Ownership",
    columns,
    rows,
    totals: {
      name: "Total",
      shares: sum("shares"),
      options: sum("options"),
      asConverted: sum("asConverted"),
      total: capTable.totalShares,
      percent: totalPercent(capTable),
      invested: capTable.totalCapitalInvested,
    },
  };
};

export const captableSummaryReport: ReportDefinition<ViewParams> = {
  id: "captable-summary",
  title: "Cap table summary",
  description:
    "Ownership by stakeholder with totals, in the fully diluted or outstanding view.",
  category: "captable",
  formats: ["pdf", "csv", "xlsx"],
  supportsAsOf: true,
  params: viewParams,
  fields: [VIEW_FIELD],
  async build(ctx, { view }) {
    const capTable = await ctx.data.capTable({ asOf: ctx.asOf, view });
    return {
      title: "Cap table summary",
      subtitle: `${VIEW_LABEL[view]} ownership`,
      companyName: ctx.company.name,
      generatedAt: ctx.generatedAt,
      asOf: ctx.asOf,
      summary: summaryBlock(capTable, ctx.company.locale),
      tables: [holdingsTable(capTable)],
      notes: capTableNotes(capTable),
    };
  },
};

export const captableDetailedReport: ReportDefinition<ViewParams> = {
  id: "captable-detailed",
  title: "Cap table (detailed)",
  description:
    "Holdings by stakeholder and share class, plus authorized, issued and par value per class.",
  category: "captable",
  formats: ["pdf", "csv", "xlsx"],
  supportsAsOf: true,
  params: viewParams,
  fields: [VIEW_FIELD],
  async build(ctx, { view }) {
    const capTable = await ctx.data.capTable({ asOf: ctx.asOf, view });
    // Classes as of `asOf` (same snapshot as the holdings), so the matrix
    // and the authorized/issued table stay consistent for past dates.
    const { shareClasses } = capTable;
    const fd = view === "fully-diluted";

    const classColumns: ReportColumn[] = shareClasses.map((sc) => ({
      key: `class:${sc.id}`,
      header: sc.name,
      type: "shares",
    }));

    const matrixColumns: ReportColumn[] = [
      { key: "name", header: "Stakeholder", type: "text" },
      ...classColumns,
      ...(fd
        ? ([
            { key: "options", header: "Options & warrants", type: "shares" },
            {
              key: "asConverted",
              header: "Convertibles (as-converted)",
              type: "shares",
            },
          ] as ReportColumn[])
        : []),
      {
        key: "total",
        header: fd ? "Fully diluted" : "Outstanding",
        type: "shares",
      },
      { key: "percent", header: "Ownership %", type: "percent", decimals: 4 },
    ];

    const matrixRows: ReportRow[] = capTable.holdings.map((h) => {
      const row: ReportRow = {
        name: h.stakeholderName,
        options: h.options,
        asConverted: h.asConverted,
        total: h.total,
        percent: h.percent,
      };
      for (const sc of shareClasses) {
        row[`class:${sc.id}`] = h.sharesByClassId[sc.id] ?? 0n;
      }
      return row;
    });

    if (fd && capTable.poolAvailable > 0n) {
      const row: ReportRow = {
        name: POOL_LABEL,
        options: 0n,
        asConverted: 0n,
        total: capTable.poolAvailable,
        percent: capTable.poolPercent,
      };
      for (const sc of shareClasses) row[`class:${sc.id}`] = 0n;
      matrixRows.push(row);
    }

    const totals: ReportRow = {
      name: "Total",
      total: capTable.totalShares,
      percent: totalPercent(capTable),
    };
    for (const key of [
      ...classColumns.map((c) => c.key),
      "options",
      "asConverted",
    ]) {
      totals[key] = matrixRows.reduce(
        (acc, r) => acc + ((r[key] as bigint | undefined) ?? 0n),
        0n,
      );
    }

    const classesTable: ReportTable = {
      title: "Share classes",
      columns: [
        { key: "name", header: "Class", type: "text" },
        { key: "prefix", header: "Prefix", type: "text" },
        { key: "type", header: "Type", type: "text" },
        { key: "authorized", header: "Authorized", type: "shares" },
        { key: "issued", header: "Issued", type: "shares" },
        { key: "available", header: "Available", type: "shares" },
        { key: "parValue", header: "Par value", type: "decimal", decimals: 6 },
        { key: "currency", header: "Currency", type: "text" },
      ],
      rows: shareClasses.map((sc) => ({
        name: sc.name,
        prefix: sc.prefix,
        type: sc.classType,
        authorized: sc.authorizedShares,
        issued: sc.issuedShares,
        available: sc.authorizedShares - sc.issuedShares,
        parValue: sc.parValue,
        currency: sc.currency,
      })),
    };

    return {
      title: "Cap table (detailed)",
      subtitle: `${VIEW_LABEL[view]} holdings by share class`,
      companyName: ctx.company.name,
      generatedAt: ctx.generatedAt,
      asOf: ctx.asOf,
      summary: summaryBlock(capTable, ctx.company.locale),
      tables: [
        {
          title: "Holdings by class",
          columns: matrixColumns,
          rows: matrixRows,
          totals,
        },
        classesTable,
      ],
      notes: capTableNotes(capTable),
    };
  },
};
