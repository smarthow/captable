import {
  type ComplianceEvent,
  addDays,
  compareDates,
  complianceEvent,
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
  title: string;
  maturityDate: Date;
}

export interface BrComplianceInput {
  companyId: string;
  entityType: "LTDA" | "SA";
  asOf: Date;
  /** Fiscal year end month (1–12). Defaults to December. */
  fiscalYearEndMonth?: number;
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
 * Acts filed at the Junta Comercial within 30 days of signature take effect
 * from the signature date (Lei 8.934/94 art. 36).
 */
export function juntaRegistrationDeadline(signedAt: Date): Date {
  return addDays(signedAt, 30);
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

  for (const act of input.corporateActs) {
    if (act.registeredAt) continue;
    events.push(
      complianceEvent({
        asOf: input.asOf,
        code: `${P}.junta_registration`,
        title: `Arquivamento na Junta Comercial – ${act.title}`,
        params: { title: act.title },
        dueDate: juntaRegistrationDeadline(act.signedAt),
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
        title: `Vencimento – ${c.title}`,
        params: { title: c.title },
        dueDate: c.maturityDate,
        relatedId: c.instrumentId,
        description:
          "Convertible instrument reaches maturity; convert, repay or extend it.",
      }),
    );
  }

  return events.sort((a, b) => compareDates(a.dueDate, b.dueDate));
}
