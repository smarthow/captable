import {
  type ComplianceEvent,
  addDays,
  compareDates,
  complianceEvent,
  isoDate,
  rollToBusinessDay,
  toUtcDate,
} from "../shared/rules";

const P = "us-de";

export interface RestrictedGrant {
  grantId: string;
  stakeholderName: string;
  /** Date the restricted property was transferred (grant or early exercise). */
  transferDate: Date;
  /** Whether the 83(b) election was already filed with the IRS. */
  electionFiledAt?: Date | null;
}

/**
 * IRC § 83(b): the election must be filed within 30 days after the transfer.
 * When the last day falls on a weekend or federal holiday the deadline moves
 * to the next business day (IRC § 7503).
 */
export function section83bDeadline(
  transferDate: Date,
  holidays?: ReadonlySet<string>,
): Date {
  return rollToBusinessDay(addDays(transferDate, 30), holidays);
}

export interface Section83bRow {
  grantId: string;
  stakeholderName: string;
  transferDate: string;
  deadline: string;
  daysRemaining: number;
  status: "FILED" | "OPEN" | "MISSED";
}

/** Report definition: 83(b) deadlines per restricted grant. */
export function section83bReport(
  grants: RestrictedGrant[],
  asOf: Date,
  holidays?: ReadonlySet<string>,
): Section83bRow[] {
  return grants
    .map((g) => {
      const deadline = section83bDeadline(g.transferDate, holidays);
      const daysRemaining = Math.round(
        compareDates(deadline, asOf) / 86_400_000,
      );
      const status: Section83bRow["status"] = g.electionFiledAt
        ? "FILED"
        : daysRemaining < 0
          ? "MISSED"
          : "OPEN";
      return {
        grantId: g.grantId,
        stakeholderName: g.stakeholderName,
        transferDate: isoDate(g.transferDate),
        deadline: isoDate(deadline),
        daysRemaining,
        status,
      };
    })
    .sort((a, b) => a.deadline.localeCompare(b.deadline));
}

/**
 * Delaware annual report and franchise tax are due March 1 for the previous
 * calendar year (8 Del. C. § 502). Returns the next due date on or after
 * `asOf`.
 */
export function delawareAnnualReportDueDate(asOf: Date): Date {
  return nextAnnualDate(asOf, 2, 1);
}

/**
 * Delaware LLCs pay a flat annual tax due June 1 and file no annual report
 * (6 Del. C. § 18-1107).
 */
export const DE_LLC_ANNUAL_TAX = "300";

export function delawareLlcTaxDueDate(asOf: Date): Date {
  return nextAnnualDate(asOf, 5, 1);
}

function nextAnnualDate(asOf: Date, month: number, day: number): Date {
  const d = toUtcDate(asOf);
  const thisYear = new Date(Date.UTC(d.getUTCFullYear(), month, day));
  return compareDates(thisYear, d) >= 0
    ? thisYear
    : new Date(Date.UTC(d.getUTCFullYear() + 1, month, day));
}

export interface RegDOffering {
  offeringId: string;
  name: string;
  /** Date of first sale (investor irrevocably committed). */
  firstSaleDate: Date;
  formDFiledAt?: Date | null;
}

/**
 * Form D is due no later than 15 calendar days after the first sale; if that
 * falls on a weekend or holiday it is due the next business day
 * (17 CFR § 230.503(a)).
 */
export function formDDeadline(
  firstSaleDate: Date,
  holidays?: ReadonlySet<string>,
): Date {
  return rollToBusinessDay(addDays(firstSaleDate, 15), holidays);
}

export interface UsDeComplianceInput {
  companyId: string;
  entityType: "C_CORP" | "LLC";
  asOf: Date;
  restrictedGrants: RestrictedGrant[];
  offerings: RegDOffering[];
  holidays?: ReadonlySet<string>;
}

export function usDeComplianceEvents(
  input: UsDeComplianceInput,
): ComplianceEvent[] {
  const events: ComplianceEvent[] = [];

  for (const g of input.restrictedGrants) {
    if (g.electionFiledAt) continue;
    events.push(
      complianceEvent({
        asOf: input.asOf,
        code: `${P}.83b_election`,
        title: `83(b) election – ${g.stakeholderName}`,
        params: { name: g.stakeholderName },
        dueDate: section83bDeadline(g.transferDate, input.holidays),
        relatedId: g.grantId,
        reference: "IRC § 83(b); Treas. Reg. § 1.83-2",
        description:
          "File the 83(b) election with the IRS within 30 days of the transfer of restricted stock.",
      }),
    );
  }

  if (input.entityType === "LLC") {
    events.push(
      complianceEvent({
        asOf: input.asOf,
        code: `${P}.llc_annual_tax`,
        title: "Delaware LLC annual tax",
        dueDate: delawareLlcTaxDueDate(input.asOf),
        relatedId: input.companyId,
        reference: "6 Del. C. § 18-1107",
        description: `Pay the Delaware LLC annual tax (USD ${DE_LLC_ANNUAL_TAX}).`,
      }),
    );
  } else {
    events.push(
      complianceEvent({
        asOf: input.asOf,
        code: `${P}.annual_report_franchise_tax`,
        title: "Delaware annual report and franchise tax",
        dueDate: delawareAnnualReportDueDate(input.asOf),
        relatedId: input.companyId,
        reference: "8 Del. C. §§ 502, 503",
        description:
          "File the annual franchise tax report and pay franchise tax with the Delaware Division of Corporations.",
      }),
    );
  }

  for (const o of input.offerings) {
    if (o.formDFiledAt) continue;
    events.push(
      complianceEvent({
        asOf: input.asOf,
        code: `${P}.form_d`,
        title: `Form D – ${o.name}`,
        params: { name: o.name },
        dueDate: formDDeadline(o.firstSaleDate, input.holidays),
        relatedId: o.offeringId,
        reference: "17 CFR § 230.503",
        description:
          "File Form D with the SEC within 15 days after the first sale of securities under Regulation D.",
      }),
    );
  }

  return events.sort((a, b) => compareDates(a.dueDate, b.dueDate));
}
