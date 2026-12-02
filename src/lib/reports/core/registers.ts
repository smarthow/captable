import type { ReportDefinition } from "../types";
import { fmtShares, sumBigInt } from "./shared";

export const securitiesLedgerReport: ReportDefinition = {
  id: "securities-ledger",
  title: "Securities ledger",
  description:
    "Every ledger transaction (issuances, transfers, cancellations, exercises, conversions…) up to the selected date.",
  category: "securities",
  formats: ["csv", "xlsx", "pdf"],
  supportsAsOf: true,
  async build(ctx) {
    const entries = await ctx.data.ledger({ asOf: ctx.asOf });
    const sorted = [...entries].sort(
      (a, b) =>
        a.effectiveDate.getTime() - b.effectiveDate.getTime() ||
        a.createdAt.getTime() - b.createdAt.getTime(),
    );
    return {
      title: "Securities ledger",
      companyName: ctx.company.name,
      generatedAt: ctx.generatedAt,
      asOf: ctx.asOf,
      summary: [{ label: "Transactions", value: String(sorted.length) }],
      tables: [
        {
          title: "Transactions",
          columns: [
            { key: "date", header: "Effective date", type: "date" },
            { key: "type", header: "Type", type: "text" },
            { key: "kind", header: "Security", type: "text" },
            { key: "ref", header: "Certificate / grant", type: "text" },
            { key: "class", header: "Class", type: "text" },
            { key: "from", header: "From", type: "text" },
            { key: "to", header: "To", type: "text" },
            { key: "quantity", header: "Quantity", type: "shares" },
            {
              key: "price",
              header: "Price per share",
              type: "decimal",
              decimals: 6,
            },
            { key: "amount", header: "Amount", type: "decimal", decimals: 2 },
            { key: "currency", header: "Currency", type: "text" },
            { key: "reversalOf", header: "Reverses", type: "text" },
            { key: "id", header: "Transaction ID", type: "text" },
          ],
          // Amounts can be in different currencies (original currency of the
          // transaction), so they are typed "decimal" with an explicit
          // currency column rather than a single-currency "money" column.
          rows: sorted.map((e) => ({
            date: e.effectiveDate,
            type: e.type,
            kind: e.securityKind,
            ref: e.securityRef,
            class: e.shareClassName,
            from: e.fromStakeholderName,
            to: e.toStakeholderName,
            quantity: e.quantity,
            price: e.pricePerShare,
            amount: e.amount,
            currency: e.currency,
            reversalOf: e.reversalOfId,
            id: e.id,
          })),
        },
      ],
      notes: [
        "The ledger is append-only: corrections appear as reversal entries referencing the original transaction.",
      ],
    };
  },
};

export const stakeholdersReport: ReportDefinition = {
  id: "stakeholders",
  title: "Stakeholder list",
  description: "All stakeholders with contact details, type and relationship.",
  category: "stakeholders",
  formats: ["csv", "xlsx", "pdf"],
  async build(ctx) {
    const stakeholders = await ctx.data.stakeholders();
    return {
      title: "Stakeholder list",
      companyName: ctx.company.name,
      generatedAt: ctx.generatedAt,
      summary: [{ label: "Stakeholders", value: String(stakeholders.length) }],
      tables: [
        {
          title: "Stakeholders",
          columns: [
            { key: "name", header: "Name", type: "text" },
            { key: "email", header: "Email", type: "text" },
            { key: "institution", header: "Institution", type: "text" },
            { key: "type", header: "Type", type: "text" },
            { key: "relationship", header: "Relationship", type: "text" },
            { key: "country", header: "Country", type: "text" },
            { key: "createdAt", header: "Added on", type: "date" },
          ],
          rows: stakeholders.map((s) => ({
            name: s.name,
            email: s.email,
            institution: s.institutionName,
            type: s.type,
            relationship: s.relationship,
            country: s.country,
            createdAt: s.createdAt,
          })),
        },
      ],
    };
  },
};

export const vestingScheduleReport: ReportDefinition = {
  id: "vesting-schedule",
  title: "Vesting schedule",
  description:
    "Vested and unvested quantities per grant at the selected date, with cliff, duration and next vesting date.",
  category: "vesting",
  formats: ["csv", "xlsx", "pdf"],
  supportsAsOf: true,
  async build(ctx) {
    const grants = await ctx.data.vesting({ asOf: ctx.asOf });
    const vested = sumBigInt(grants.map((g) => g.vested));
    const unvested = sumBigInt(grants.map((g) => g.unvested));
    const locale = ctx.company.locale;
    return {
      title: "Vesting schedule",
      companyName: ctx.company.name,
      generatedAt: ctx.generatedAt,
      asOf: ctx.asOf,
      summary: [
        { label: "Grants", value: String(grants.length) },
        { label: "Vested", value: fmtShares(vested, locale) },
        { label: "Unvested", value: fmtShares(unvested, locale) },
      ],
      tables: [
        {
          title: "Grants",
          columns: [
            { key: "holder", header: "Stakeholder", type: "text" },
            { key: "kind", header: "Security", type: "text" },
            { key: "ref", header: "Certificate / grant", type: "text" },
            { key: "issueDate", header: "Issue date", type: "date" },
            { key: "start", header: "Vesting start", type: "date" },
            { key: "cliff", header: "Cliff (months)", type: "text" },
            { key: "duration", header: "Vesting (months)", type: "text" },
            { key: "quantity", header: "Quantity", type: "shares" },
            { key: "vested", header: "Vested", type: "shares" },
            { key: "unvested", header: "Unvested", type: "shares" },
            { key: "next", header: "Next vesting", type: "date" },
          ],
          rows: grants.map((g) => ({
            holder: g.stakeholderName,
            kind: g.securityKind,
            ref: g.securityRef,
            issueDate: g.issueDate,
            start: g.vestingStartDate,
            cliff: String(g.cliffMonths),
            duration: String(g.vestingMonths),
            quantity: g.quantity,
            vested: g.vested,
            unvested: g.unvested,
            next: g.nextVestingDate,
          })),
          totals: {
            holder: "Total",
            quantity: sumBigInt(grants.map((g) => g.quantity)),
            vested,
            unvested,
          },
        },
      ],
    };
  },
};
