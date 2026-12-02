import { Decimal } from "@/lib/captable/decimal";
import type {
  CancellationInput,
  ExerciseInput,
  RepurchaseInput,
  ReversalInput,
  TransactionFlowInput,
  TransferInput,
} from "./schemas";
import type {
  LedgerEntryDraft,
  LedgerEntryRecord,
  PlanResult,
  SourceHolding,
  TransactionType,
  ValidationIssue,
} from "./types";

/**
 * Pure planning of ledger flows. Given validated input and the source lot
 * (positions computed by the cap table engine as of the effective date), it
 * returns the entries to append — or why the flow is not allowed.
 *
 * Nothing here mutates or deletes existing entries: corrections are reversals.
 * Ledger-wide consistency (no negative positions after replay) and
 * jurisdiction rules are checked by the service with the engine and packs.
 */

export const TX_ISSUE = {
  quantityExceedsOutstanding: "transactions.quantity_exceeds_outstanding",
  quantityExceedsVested: "transactions.quantity_exceeds_vested",
  quantityExceedsUnvested: "transactions.quantity_exceeds_unvested",
  sameParty: "transactions.same_party",
  wrongSecurityKind: "transactions.wrong_security_kind",
  optionExpired: "transactions.option_expired",
  futureEffectiveDate: "transactions.future_effective_date",
  approvalAfterEffective: "transactions.approval_after_effective",
  reversalBeforeOriginal: "transactions.reversal_before_original",
  alreadyReversed: "transactions.already_reversed",
  cannotReverseReversal: "transactions.cannot_reverse_reversal",
  reverseParentInstead: "transactions.reverse_parent_instead",
  negativePosition: "transactions.negative_position",
} as const;

export interface PlanContext {
  /** "Today" (end of day is the latest allowed effective date). */
  now: Date;
}

const error = (
  code: string,
  message: string,
  field?: string,
): ValidationIssue => ({ code, message, field, severity: "error" });

const warning = (
  code: string,
  message: string,
  field?: string,
): ValidationIssue => ({ code, message, field, severity: "warning" });

const fmt = (value: bigint) => value.toLocaleString("en-US");

const endOfUtcDay = (date: Date) => {
  const d = new Date(date);
  d.setUTCHours(23, 59, 59, 999);
  return d;
};

const amountOf = (quantity: bigint, price: Decimal | null) =>
  price ? price.mul(quantity.toString()) : null;

function commonIssues(
  input: { effectiveDate: Date; approvalDate: Date },
  ctx: PlanContext,
) {
  const issues: ValidationIssue[] = [];
  if (input.effectiveDate > endOfUtcDay(ctx.now)) {
    issues.push(
      error(
        TX_ISSUE.futureEffectiveDate,
        "The ledger records events that already happened; the effective date cannot be in the future",
        "effectiveDate",
      ),
    );
  }
  if (input.approvalDate > endOfUtcDay(input.effectiveDate)) {
    issues.push(
      warning(
        TX_ISSUE.approvalAfterEffective,
        "Approval date is after the effective date (ratification)",
        "approvalDate",
      ),
    );
  }
  return issues;
}

function requireKind(
  holding: SourceHolding,
  kind: SourceHolding["kind"],
  field: string,
) {
  return holding.kind === kind
    ? []
    : [
        error(
          TX_ISSUE.wrongSecurityKind,
          kind === "SHARE"
            ? "Select a share certificate"
            : "Select an option grant",
          field,
        ),
      ];
}

function outstandingIssue(holding: SourceHolding, quantity: bigint) {
  return quantity > holding.outstanding
    ? [
        error(
          TX_ISSUE.quantityExceedsOutstanding,
          `Only ${fmt(
            holding.outstanding,
          )} units are outstanding on this security`,
          "quantity",
        ),
      ]
    : [];
}

const vestedOutstanding = (holding: SourceHolding) => {
  const vested = holding.outstanding - holding.unvestedOutstanding;
  return vested > 0n ? vested : 0n;
};

/**
 * Engine security reference for a lot. Ledger-created lots (`tx:<id>`) have
 * no Share row; the engine then debits FIFO within the holder's share class.
 */
const securityRef = (holding: SourceHolding) => {
  // Engine ids such as `tx:<id>` or `investment:<id>` are synthetic lots.
  const isLedgerLot = holding.securityId.includes(":");
  return {
    shareId:
      holding.kind === "SHARE" && !isLedgerLot ? holding.securityId : null,
    optionId: holding.kind === "OPTION" ? holding.securityId : null,
  };
};

function baseDraft(
  input: {
    effectiveDate: Date;
    approvalDate: Date;
    documentId?: string;
    notes?: string;
  },
  holding: SourceHolding,
  type: TransactionType,
  quantity: bigint,
): LedgerEntryDraft {
  return {
    key: "main",
    parentKey: null,
    type,
    kind: holding.kind,
    effectiveDate: input.effectiveDate,
    approvalDate: input.approvalDate,
    documentId: input.documentId ?? null,
    shareClassId: holding.shareClassId,
    equityPlanId: holding.equityPlanId,
    ...securityRef(holding),
    fromStakeholderId: holding.stakeholderId,
    toStakeholderId: null,
    quantity,
    pricePerShare: null,
    amount: null,
    currency: holding.currency,
    needsCertificate: false,
    cancelledCertificateNumber: null,
    reversalOfId: null,
    notes: input.notes ?? null,
  };
}

function finish(
  issues: ValidationIssue[],
  entries: () => LedgerEntryDraft[],
): PlanResult {
  if (issues.some((i) => i.severity === "error")) return { ok: false, issues };
  return { ok: true, entries: entries(), warnings: issues };
}

/**
 * Secondary transfer of vested shares to another stakeholder. The transferee
 * receives a new certificate of the same class; the source certificate is
 * recorded as cancelled on the entry.
 */
export function planTransfer(
  input: TransferInput,
  holding: SourceHolding,
  ctx: PlanContext,
): PlanResult {
  const issues = [
    ...commonIssues(input, ctx),
    ...requireKind(holding, "SHARE", "shareId"),
    ...outstandingIssue(holding, input.quantity),
  ];

  if (input.toStakeholderId === holding.stakeholderId) {
    issues.push(
      error(
        TX_ISSUE.sameParty,
        "Transferor and transferee must be different stakeholders",
        "toStakeholderId",
      ),
    );
  }

  const vested = vestedOutstanding(holding);
  if (input.quantity <= holding.outstanding && input.quantity > vested) {
    issues.push(
      error(
        TX_ISSUE.quantityExceedsVested,
        `Unvested shares cannot be transferred; ${fmt(
          vested,
        )} vested shares available`,
        "quantity",
      ),
    );
  }

  const price = input.pricePerShare ? new Decimal(input.pricePerShare) : null;
  return finish(issues, () => [
    {
      ...baseDraft(input, holding, "TRANSFER", input.quantity),
      toStakeholderId: input.toStakeholderId,
      pricePerShare: price,
      amount: amountOf(input.quantity, price),
      needsCertificate: true,
      cancelledCertificateNumber: holding.certificateNumber,
    },
  ]);
}

/** Cancellation (forfeiture) of shares or options. */
export function planCancellation(
  input: CancellationInput,
  holding: SourceHolding,
  ctx: PlanContext,
): PlanResult {
  const issues = [
    ...commonIssues(input, ctx),
    ...requireKind(
      holding,
      input.shareId ? "SHARE" : "OPTION",
      input.shareId ? "shareId" : "optionId",
    ),
    ...outstandingIssue(holding, input.quantity),
  ];

  return finish(issues, () => [
    {
      ...baseDraft(input, holding, "CANCELLATION", input.quantity),
      cancelledCertificateNumber:
        holding.kind === "SHARE" ? holding.certificateNumber : null,
    },
  ]);
}

/** Company repurchase of unvested shares (e.g. after a service termination). */
export function planRepurchase(
  input: RepurchaseInput,
  holding: SourceHolding,
  ctx: PlanContext,
): PlanResult {
  const issues = [
    ...commonIssues(input, ctx),
    ...requireKind(holding, "SHARE", "shareId"),
    ...outstandingIssue(holding, input.quantity),
  ];

  if (
    input.quantity <= holding.outstanding &&
    input.quantity > holding.unvestedOutstanding
  ) {
    issues.push(
      error(
        TX_ISSUE.quantityExceedsUnvested,
        `Only unvested shares can be repurchased; ${fmt(
          holding.unvestedOutstanding,
        )} unvested shares available`,
        "quantity",
      ),
    );
  }

  const price = new Decimal(input.pricePerShare);
  return finish(issues, () => [
    {
      ...baseDraft(input, holding, "REPURCHASE", input.quantity),
      pricePerShare: price,
      amount: amountOf(input.quantity, price),
      cancelledCertificateNumber: holding.certificateNumber,
    },
  ]);
}

/**
 * Exercise of vested options: an EXERCISE entry debits the options, and a
 * child ISSUANCE (linked by parentTransactionId) issues shares of
 * `shareClassId` to the holder under a new certificate.
 */
export function planExercise(
  input: ExerciseInput,
  holding: SourceHolding,
  ctx: PlanContext,
): PlanResult {
  const issues = [
    ...commonIssues(input, ctx),
    ...requireKind(holding, "OPTION", "optionId"),
    ...outstandingIssue(holding, input.quantity),
  ];

  const vested = vestedOutstanding(holding);
  if (input.quantity <= holding.outstanding && input.quantity > vested) {
    issues.push(
      error(
        TX_ISSUE.quantityExceedsVested,
        `Only vested options can be exercised; ${fmt(
          vested,
        )} vested options available`,
        "quantity",
      ),
    );
  }

  if (holding.expirationDate && input.effectiveDate > holding.expirationDate) {
    issues.push(
      error(
        TX_ISSUE.optionExpired,
        "This option grant expired before the exercise date",
        "effectiveDate",
      ),
    );
  }

  const price = holding.exercisePrice ?? null;
  return finish(issues, () => {
    const exercise: LedgerEntryDraft = {
      ...baseDraft(input, holding, "EXERCISE", input.quantity),
      pricePerShare: price,
      amount: amountOf(input.quantity, price),
    };
    const issuance: LedgerEntryDraft = {
      ...baseDraft(input, holding, "ISSUANCE", input.quantity),
      key: "issuance",
      parentKey: exercise.key,
      kind: "SHARE",
      shareClassId: input.shareClassId,
      shareId: null,
      optionId: null,
      fromStakeholderId: null,
      toStakeholderId: holding.stakeholderId,
      pricePerShare: price,
      amount: amountOf(input.quantity, price),
      needsCertificate: true,
    };
    return [exercise, issuance];
  });
}

export function planFlow(
  input: TransactionFlowInput,
  holding: SourceHolding,
  ctx: PlanContext,
): PlanResult {
  switch (input.flow) {
    case "transfer":
      return planTransfer(input, holding, ctx);
    case "cancellation":
      return planCancellation(input, holding, ctx);
    case "repurchase":
      return planRepurchase(input, holding, ctx);
    case "exercise":
      return planExercise(input, holding, ctx);
  }
}

/**
 * Reversal of an existing entry and of its derived (child) entries, e.g. the
 * share issuance created by an exercise. Each reversal copies the original's
 * economic fields and sets `reversalOfId`; the engine drops both from replay.
 * Certificates issued by the originals are voided.
 */
export function planReversal(
  input: ReversalInput,
  original: LedgerEntryRecord,
  children: readonly LedgerEntryRecord[],
  ctx: PlanContext,
): PlanResult {
  const issues = commonIssues(input, ctx);

  if (original.reversalOfId) {
    issues.push(
      error(
        TX_ISSUE.cannotReverseReversal,
        "A reversal cannot be reversed; record a new transaction instead",
        "transactionId",
      ),
    );
  }
  if (original.parentTransactionId) {
    issues.push(
      error(
        TX_ISSUE.reverseParentInstead,
        "This entry was derived from another transaction (e.g. an exercise); reverse that transaction instead",
        "transactionId",
      ),
    );
  }
  if (original.reversedById) {
    issues.push(
      error(
        TX_ISSUE.alreadyReversed,
        "This transaction has already been reversed",
        "transactionId",
      ),
    );
  }
  if (input.effectiveDate < original.effectiveDate) {
    issues.push(
      error(
        TX_ISSUE.reversalBeforeOriginal,
        "A reversal cannot be effective before the entry it reverses",
        "effectiveDate",
      ),
    );
  }

  const mirror = (
    entry: LedgerEntryRecord,
    index: number,
  ): LedgerEntryDraft => ({
    key: index === 0 ? "main" : `child-${index}`,
    parentKey: null,
    type: entry.type,
    kind: entry.kind,
    effectiveDate: input.effectiveDate,
    approvalDate: input.approvalDate,
    documentId: input.documentId ?? null,
    shareClassId: entry.shareClassId,
    equityPlanId: entry.equityPlanId,
    shareId: entry.shareId,
    optionId: entry.optionId,
    fromStakeholderId: entry.fromStakeholderId,
    toStakeholderId: entry.toStakeholderId,
    quantity: entry.quantity,
    pricePerShare: entry.pricePerShare,
    amount: entry.amount,
    currency: entry.currency,
    needsCertificate: false,
    cancelledCertificateNumber: entry.certificateNumber,
    reversalOfId: entry.id,
    notes: input.reason,
  });

  const toReverse = [
    original,
    ...children.filter((c) => !c.reversedById && !c.reversalOfId),
  ];
  return finish(issues, () => toReverse.map(mirror));
}

/** Converts an engine replay failure into a user-facing issue. */
export function negativePositionIssue(detail?: string): ValidationIssue {
  return error(
    TX_ISSUE.negativePosition,
    detail
      ? `This would leave a negative position: ${detail}`
      : "This would leave a negative position in the ledger",
  );
}
