import {
  type ComplianceEvent,
  addDays,
  compareDates,
  complianceEvent,
  isoDate,
  rollToBusinessDay,
  toUtcDate,
} from "../shared/rules";

const P = "br";

export interface PendingCorporateAct {
  actId: string;
  /** e.g. "Alteração contratual – aumento de capital". */
  title: string;
  signedAt: Date;
  registeredAt?: Date | null;
}

export interface ConvertibleMaturity {
  instrumentId: string;
  /** Instrument template code or kind, e.g. "BR_MUTUO_CONVERSIVEL". */
  instrument: string;
  /** Principal as a decimal string, e.g. "100000.00". */
  amount: string;
  /** ISO 4217 currency of the principal. */
  currency: string;
  maturityDate: Date;
}

export interface BrComplianceInput {
  companyId: string;
  entityType: "LTDA" | "SA";
  asOf: Date;
  /** Fiscal year end month (1–12). Defaults to December. */
  fiscalYearEndMonth?: number;
  /**
   * Date of the last annual meeting that approved accounts, when known. If
   * the meeting for the last closed fiscal year is missing and its deadline
   * passed, an overdue (error) event is raised.
   */
  lastAnnualMeetingAt?: Date | null;
  /** Holidays (ISO dates) for business-day deadlines. */
  holidays?: ReadonlySet<string>;
  corporateActs: PendingCorporateAct[];
  /**
   * Outstanding convertibles only (not converted or repaid). Matured ones are
   * reported as overdue.
   */
  convertibles: ConvertibleMaturity[];
}

/**
 * Accounts must be approved within the four months following the fiscal
 * year end (Código Civil art. 1.078; Lei 6.404/76 art. 132).
 */
export function annualMeetingDueDate(
  asOf: Date,
  fiscalYearEndMonth = 12,
): Date {
  const d = toUtcDate(asOf);
  for (const year of [d.getUTCFullYear() - 1, d.getUTCFullYear()]) {
    // Last day of the 4th month after fiscal year end.
    const due = new Date(Date.UTC(year, fiscalYearEndMonth + 4, 0));
    if (compareDates(due, d) >= 0) return due;
  }
  return new Date(Date.UTC(d.getUTCFullYear() + 1, fiscalYearEndMonth + 4, 0));
}

/**
 * Most recent annual-meeting deadline strictly before `asOf`, with the fiscal
 * year end it refers to.
 */
export function previousAnnualMeeting(
  asOf: Date,
  fiscalYearEndMonth = 12,
): { fiscalYearEnd: Date; dueDate: Date } {
  const d = toUtcDate(asOf);
  let year = d.getUTCFullYear();
  for (;;) {
    const dueDate = new Date(Date.UTC(year, fiscalYearEndMonth + 4, 0));
    if (compareDates(dueDate, d) < 0) {
      return {
        fiscalYearEnd: new Date(Date.UTC(year, fiscalYearEndMonth, 0)),
        dueDate,
      };
    }
    year--;
  }
}

/**
 * Acts filed at the Junta Comercial within 30 days of signature take effect
 * from the signature date (Lei 8.934/94 art. 36); a deadline on a weekend or
 * holiday moves to the next business day.
 */
export function juntaRegistrationDeadline(
  signedAt: Date,
  holidays?: ReadonlySet<string>,
): Date {
  return rollToBusinessDay(addDays(signedAt, 30), holidays);
}

export function brComplianceEvents(
  input: BrComplianceInput,
): ComplianceEvent[] {
  const events: ComplianceEvent[] = [
    complianceEvent({
      asOf: input.asOf,
      // Distinct codes so translated UIs keep the AGO vs Ltda wording.
      code:
        input.entityType === "SA"
          ? `${P}.annual_shareholders_meeting`
          : `${P}.annual_meeting`,
      title:
        input.entityType === "SA"
          ? "Assembleia geral ordinária (AGO)"
          : "Reunião/assembleia anual de sócios",
      dueDate: annualMeetingDueDate(input.asOf, input.fiscalYearEndMonth),
      relatedId: input.companyId,
      reference:
        input.entityType === "SA"
          ? "Lei 6.404/76 art. 132"
          : "Código Civil art. 1.078",
      description:
        "Approve the financial statements and allocate results within four months after the fiscal year end.",
    }),
  ];

  if (input.lastAnnualMeetingAt !== undefined) {
    const prev = previousAnnualMeeting(input.asOf, input.fiscalYearEndMonth);
    const held =
      input.lastAnnualMeetingAt !== null &&
      compareDates(input.lastAnnualMeetingAt, prev.fiscalYearEnd) > 0;
    if (!held) {
      events.push(
        complianceEvent({
          asOf: input.asOf,
          code:
            input.entityType === "SA"
              ? `${P}.annual_meeting_overdue_sa`
              : `${P}.annual_meeting_overdue`,
          title:
            input.entityType === "SA"
              ? "AGO em atraso"
              : "Reunião/assembleia anual de sócios em atraso",
          dueDate: prev.dueDate,
          relatedId: input.companyId,
          reference:
            input.entityType === "SA"
              ? "Lei 6.404/76 art. 132"
              : "Código Civil art. 1.078",
          description:
            "The accounts of the last closed fiscal year were not approved within four months.",
        }),
      );
    }
  }

  for (const act of input.corporateActs) {
    if (act.registeredAt) continue;
    events.push(
      complianceEvent({
        asOf: input.asOf,
        code: `${P}.junta_registration`,
        title: `Arquivamento na Junta Comercial – ${act.title}`,
        // Raw values; the UI translates `act` and formats `date` by locale.
        params: { act: act.title, date: isoDate(act.signedAt) },
        dueDate: juntaRegistrationDeadline(act.signedAt, input.holidays),
        relatedId: act.actId,
        reference: "Lei 8.934/94 arts. 32 e 36",
        description:
          "File within 30 days of signature so the act takes effect from its signature date.",
      }),
    );
  }

  for (const c of input.convertibles) {
    events.push(
      complianceEvent({
        asOf: input.asOf,
        code: `${P}.convertible_maturity`,
        title: `Vencimento – ${c.instrument} ${c.currency} ${c.amount}`,
        // Raw values; the UI translates `instrument` and formats `amount`.
        params: {
          instrument: c.instrument,
          amount: c.amount,
          currency: c.currency,
        },
        dueDate: c.maturityDate,
        relatedId: c.instrumentId,
        description:
          "Convertible instrument reaches maturity; convert, repay or extend it.",
      }),
    );
  }

  return events.sort((a, b) => compareDates(a.dueDate, b.dueDate));
}
