import { Decimal } from "@/lib/captable/decimal";
import type {
  AnyReportDefinition,
  DecimalLike,
  ReportDefinition,
} from "@/lib/reports/types";
import { z } from "zod";
import { section83bReport } from "./compliance";
import { estimateDelawareFranchiseTax } from "./franchise-tax";

const toDecimal = (v: DecimalLike) => new Decimal(v.toFixed());

const decimalString = z
  .string()
  .trim()
  .regex(/^\d+(\.\d+)?$/, "Must be a non-negative decimal number");

const franchiseTaxParams = z.object({
  totalGrossAssets: decimalString,
  largeCorporateFiler: z
    .enum(["no", "yes"])
    .optional()
    .transform((v) => v === "yes"),
});

export const franchiseTaxReport: ReportDefinition<
  z.output<typeof franchiseTaxParams>
> = {
  id: "us-de.franchise-tax",
  title: "Delaware franchise tax estimate",
  description:
    "Compares the Authorized Shares and Assumed Par Value Capital methods and recommends the lower tax.",
  category: "tax",
  formats: ["pdf", "csv", "xlsx"],
  supportsAsOf: true,
  params: franchiseTaxParams,
  fields: [
    {
      name: "totalGrossAssets",
      label: "Total gross assets (Form 1120, Schedule L)",
      kind: "decimal",
      required: true,
      currency: "USD",
    },
    {
      name: "largeCorporateFiler",
      label: "Large Corporate Filer",
      kind: "select",
      options: [
        { value: "no", label: "No" },
        { value: "yes", label: "Yes" },
      ],
      defaultValue: "no",
    },
  ],
  async build(ctx, params) {
    // As of the report date, not "now": later issuances must not count.
    const { shareClasses: classes } = await ctx.data.capTable({
      asOf: ctx.asOf,
      view: "outstanding",
    });
    const issuedShares = classes.reduce((s, c) => s + c.issuedShares, 0n);
    const estimate = estimateDelawareFranchiseTax({
      shareClasses: classes.map((c) => ({
        name: c.name,
        authorizedShares: c.authorizedShares,
        parValue: c.parValue ? toDecimal(c.parValue) : null,
      })),
      issuedShares,
      totalGrossAssets: new Decimal(params.totalGrossAssets),
      largeCorporateFiler: params.largeCorporateFiler,
    });
    const apvc = estimate.assumedParValueCapital;

    return {
      title: "Delaware franchise tax estimate",
      companyName: ctx.company.name,
      generatedAt: ctx.generatedAt,
      asOf: ctx.asOf,
      summary: [
        {
          label: "Recommended method",
          value:
            estimate.recommendedMethod === "AUTHORIZED_SHARES"
              ? "Authorized Shares"
              : "Assumed Par Value Capital",
        },
        {
          label: "Franchise tax",
          value: `USD ${estimate.franchiseTax.toFixed(2)}`,
        },
        {
          label: "Annual report fee",
          value: `USD ${estimate.annualReportFee.toFixed(2)}`,
        },
        {
          label: "Total due (March 1)",
          value: `USD ${estimate.totalDue.toFixed(2)}`,
        },
      ],
      tables: [
        {
          title: "Methods",
          columns: [
            { key: "method", header: "Method", type: "text" },
            { key: "basis", header: "Basis", type: "text" },
            { key: "tax", header: "Tax", type: "money", currency: "USD" },
          ],
          rows: [
            {
              method: "Authorized Shares",
              basis: `${estimate.authorizedShares.totalAuthorizedShares} authorized shares`,
              tax: estimate.authorizedShares.tax,
            },
            {
              method: "Assumed Par Value Capital",
              basis: apvc.available
                ? `Assumed par ${apvc.assumedPar.toFixed(
                    6,
                  )}; APVC ${apvc.assumedParValueCapital.toFixed(2)}`
                : "Not available (no issued shares)",
              tax: apvc.available ? apvc.tax : null,
            },
          ],
        },
        {
          title: "Assumed Par Value Capital by class",
          columns: [
            { key: "name", header: "Class", type: "text" },
            { key: "authorized", header: "Authorized", type: "shares" },
            { key: "par", header: "Applied par", type: "decimal", decimals: 6 },
            { key: "value", header: "Value", type: "money", currency: "USD" },
          ],
          rows: apvc.available
            ? apvc.lines.map((l) => ({
                name: l.name,
                authorized: l.authorizedShares,
                par: l.appliedPar,
                value: l.value,
              }))
            : [],
        },
      ],
      notes: [
        `Issued shares used for the assumed par: ${issuedShares}.`,
        "Estimate based on the Delaware Division of Corporations rate schedule (8 Del. C. § 503). The filed annual report is authoritative.",
        "Applies to corporations only. Delaware LLCs pay a flat annual tax (USD 300, due June 1) instead and file no annual report.",
      ],
    };
  },
};

export const section83bDeadlinesReport: ReportDefinition = {
  id: "us-de.83b-deadlines",
  title: "83(b) election deadlines",
  description:
    "30-day IRS 83(b) election deadline for each restricted stock grant subject to vesting.",
  category: "tax",
  formats: ["pdf", "csv", "xlsx"],
  supportsAsOf: true,
  async build(ctx) {
    const grants = (await ctx.data.vesting({ asOf: ctx.asOf })).filter(
      (g) => g.securityKind === "SHARE" && g.vestingMonths > 0,
    );
    const rows = section83bReport(
      grants.flatMap((g) => {
        const transferDate = g.issueDate ?? g.vestingStartDate;
        return transferDate
          ? [
              {
                grantId: g.securityRef ?? g.securityId,
                stakeholderName: g.stakeholderName,
                transferDate,
              },
            ]
          : [];
      }),
      ctx.asOf,
    );
    return {
      title: "83(b) election deadlines",
      companyName: ctx.company.name,
      generatedAt: ctx.generatedAt,
      asOf: ctx.asOf,
      tables: [
        {
          title: "Restricted stock grants",
          columns: [
            { key: "grant", header: "Grant", type: "text" },
            { key: "holder", header: "Holder", type: "text" },
            { key: "transfer", header: "Transfer date", type: "date" },
            { key: "deadline", header: "Deadline", type: "date" },
            { key: "days", header: "Days remaining", type: "text" },
            { key: "status", header: "Status", type: "text" },
          ],
          rows: rows.map((r) => ({
            grant: r.grantId,
            holder: r.stakeholderName,
            transfer: new Date(`${r.transferDate}T00:00:00Z`),
            deadline: new Date(`${r.deadline}T00:00:00Z`),
            days: String(r.daysRemaining),
            status:
              r.status === "OPEN" ? "Open" : "Deadline passed – confirm filing",
          })),
        },
      ],
      notes: [
        "Deadline: 30 days after transfer, moved to the next business day when it falls on a weekend (IRC § 83(b), § 7503). Federal holidays are not applied.",
      ],
    };
  },
};

export const usDeReports: readonly AnyReportDefinition[] = [
  franchiseTaxReport,
  section83bDeadlinesReport,
];
