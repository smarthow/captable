import "server-only";

import {
  type Decimal,
  type DecimalLike,
  toDecimal,
} from "@/lib/captable/decimal";
import type {
  LedgerEntryDraft,
  ValidationIssue,
} from "@/lib/transactions/types";
import type { PrismaTransactionalClient } from "@/server/db";
import {
  type ActorContext,
  type BeforeInsertHook,
  appendLedgerEntries,
} from "./service";

/**
 * The single programmatic writer of the SecurityTransaction ledger.
 *
 * Fundraise (rounds/investments) and convertibles call these instead of
 * writing ledger rows themselves. Every function:
 *  - runs inside the caller's Prisma transaction (update your source record
 *    and post the ledger atomically);
 *  - takes the per-company ledger lock, replays ledger + new entries through
 *    the engine (no negative positions), runs the jurisdiction pack and the
 *    authorized-shares hook, allocates certificates and writes Audit;
 *  - posts entries as POSTED (the calling feature owns approval);
 *  - throws `LedgerWriteError` (with structured issues) when validation
 *    fails, so the caller's transaction rolls back.
 *
 * Callers must authorize the actor first, e.g.
 * `assertAuthorized(actor, "fundraise", "create", companyId)`.
 */

export class LedgerWriteError extends Error {
  constructor(public readonly issues: ValidationIssue[]) {
    super(
      issues.find((i) => i.severity === "error")?.message ??
        "Ledger validation failed",
    );
    this.name = "LedgerWriteError";
  }
}

export interface WriterActor {
  companyId: string;
  /** User performing the action (session user, API token owner, MCP user). */
  actorUserId: string;
  /** Request metadata for Audit; defaults to "system". */
  requestIp?: string;
  userAgent?: string;
  /** e.g. "fundraise", "convertibles", "mcp:<client>". */
  via?: string;
}

export type ConvertibleKind = "SAFE" | "CONVERTIBLE_NOTE";

export interface PostIssuanceInput extends WriterActor {
  stakeholderId: string;
  shareClassId: string;
  quantity: bigint;
  pricePerShare?: DecimalLike | null;
  /** Cash (or equivalent) paid; defaults to quantity × pricePerShare. */
  amount?: DecimalLike | null;
  currency: string;
  effectiveDate: Date;
  boardApprovalDate?: Date | null;
  fundingRoundId?: string | null;
  investmentId?: string | null;
  documentId?: string | null;
  notes?: string | null;
}

export interface PostIssuanceResult {
  shareId: string;
  transactionId: string;
  certificateId: string;
}

export interface ConvertibleRef extends WriterActor {
  kind: ConvertibleKind;
  /** Safe.id or ConvertibleNote.id */
  instrumentId: string;
  stakeholderId: string;
  currency: string;
  effectiveDate: Date;
  approvalDate?: Date | null;
  documentId?: string | null;
  notes?: string | null;
}

export interface IssueConvertibleInput extends ConvertibleRef {
  principal: DecimalLike;
  fundingRoundId?: string | null;
}

export interface CloseConvertibleInput extends ConvertibleRef {
  /** Principal being closed (repaid or cancelled). */
  principal: DecimalLike;
}

export interface ConvertConvertibleInput extends ConvertibleRef {
  /** Principal + accrued interest converting. */
  conversionAmount: DecimalLike;
  /** Conversion price per share (from the engine's convertInstrument). */
  pricePerShare: DecimalLike;
  /** Shares issued (from the engine's convertInstrument). */
  shares: bigint;
  shareClassId: string;
  fundingRoundId?: string | null;
}

export interface ConvertConvertibleResult {
  conversionTransactionId: string;
  issuanceTransactionId: string;
  shareId: string;
  certificateId: string;
}

const emptyDraft = (
  input: {
    effectiveDate: Date;
    currency: string;
    documentId?: string | null;
    notes?: string | null;
  },
  approvalDate: Date | null,
): Omit<LedgerEntryDraft, "type" | "kind" | "quantity"> => ({
  key: "main",
  parentKey: null,
  effectiveDate: input.effectiveDate,
  approvalDate,
  documentId: input.documentId ?? null,
  shareClassId: null,
  equityPlanId: null,
  shareId: null,
  optionId: null,
  fromStakeholderId: null,
  toStakeholderId: null,
  pricePerShare: null,
  amount: null,
  currency: input.currency,
  needsCertificate: false,
  cancelledCertificateNumber: null,
  reversalOfId: null,
  notes: input.notes ?? null,
});

const instrumentLink = (kind: ConvertibleKind, id: string) =>
  kind === "SAFE"
    ? { safeId: id, convertibleNoteId: null }
    : { safeId: null, convertibleNoteId: id };

export async function resolveActor(
  tx: PrismaTransactionalClient,
  input: WriterActor,
): Promise<ActorContext> {
  const member = await tx.member.findFirst({
    where: {
      userId: input.actorUserId,
      companyId: input.companyId,
      status: "ACTIVE",
    },
    select: { id: true, user: { select: { name: true } } },
  });
  if (!member) {
    throw new LedgerWriteError([
      {
        code: "transactions.actor_not_member",
        message: "The acting user is not an active member of this company",
        severity: "error",
      },
    ]);
  }
  return {
    companyId: input.companyId,
    userId: input.actorUserId,
    memberId: member.id,
    userName: member.user?.name ?? null,
    requestIp: input.requestIp ?? "system",
    userAgent: input.userAgent ?? "system",
    via: input.via,
  };
}

async function assertBelongs(
  tx: PrismaTransactionalClient,
  companyId: string,
  refs: {
    stakeholderId?: string;
    shareClassId?: string;
    instrument?: { kind: ConvertibleKind; id: string };
  },
) {
  const issues: ValidationIssue[] = [];
  if (refs.stakeholderId) {
    const n = await tx.stakeholder.count({
      where: { id: refs.stakeholderId, companyId },
    });
    if (!n) {
      issues.push({
        code: "transactions.not_found",
        message: "Unknown stakeholder",
        field: "stakeholderId",
        severity: "error",
      });
    }
  }
  if (refs.shareClassId) {
    const n = await tx.shareClass.count({
      where: { id: refs.shareClassId, companyId },
    });
    if (!n) {
      issues.push({
        code: "transactions.not_found",
        message: "Unknown share class",
        field: "shareClassId",
        severity: "error",
      });
    }
  }
  if (refs.instrument) {
    const { kind, id } = refs.instrument;
    const n =
      kind === "SAFE"
        ? await tx.safe.count({ where: { id, companyId } })
        : await tx.convertibleNote.count({ where: { id, companyId } });
    if (!n) {
      issues.push({
        code: "transactions.not_found",
        message: kind === "SAFE" ? "Unknown SAFE" : "Unknown convertible note",
        field: "instrumentId",
        severity: "error",
      });
    }
  }
  if (issues.length) throw new LedgerWriteError(issues);
}

async function commit(
  tx: PrismaTransactionalClient,
  actor: ActorContext,
  drafts: LedgerEntryDraft[],
  beforeInsert?: BeforeInsertHook,
) {
  const result = await appendLedgerEntries(tx, actor, drafts, {
    beforeInsert,
  });
  if (!result.success) throw new LedgerWriteError(result.issues);
  return result.transactionIds;
}

/**
 * Creates the Share record (certificate) backing a share ISSUANCE, using the
 * certificate number allocated for the entry.
 */
function shareCreator(
  tx: PrismaTransactionalClient,
  companyId: string,
  input: {
    stakeholderId: string;
    shareClassId: string;
    quantity: bigint;
    pricePerShare: Decimal | null;
    amount: Decimal | null;
    currency: string;
    effectiveDate: Date;
    boardApprovalDate: Date | null;
  },
  issuanceKey: string,
  out: { shareId?: string; certificateId?: string },
): BeforeInsertHook {
  return async (draft, certificateNumber) => {
    if (draft.key !== issuanceKey) return undefined;
    if (!certificateNumber) {
      throw new LedgerWriteError([
        {
          code: "transactions.certificate_missing",
          message: "No certificate could be allocated for the issuance",
          severity: "error",
        },
      ]);
    }
    const share = await tx.share.create({
      data: {
        companyId,
        stakeholderId: input.stakeholderId,
        shareClassId: input.shareClassId,
        status: "ACTIVE",
        certificateId: certificateNumber,
        quantity: input.quantity,
        pricePerShare: input.pricePerShare,
        capitalContribution: input.amount,
        currency: input.currency,
        issueDate: input.effectiveDate,
        boardApprovalDate: input.boardApprovalDate ?? input.effectiveDate,
      },
      select: { id: true },
    });
    out.shareId = share.id;
    out.certificateId = certificateNumber;
    return { shareId: share.id };
  };
}

/** Issues shares (e.g. a priced round investment) with a new certificate. */
export async function postIssuance(
  tx: PrismaTransactionalClient,
  input: PostIssuanceInput,
): Promise<PostIssuanceResult> {
  if (input.quantity <= 0n) {
    throw new LedgerWriteError([
      {
        code: "transactions.invalid_quantity",
        message: "Quantity must be greater than zero",
        field: "quantity",
        severity: "error",
      },
    ]);
  }
  const actor = await resolveActor(tx, input);
  await assertBelongs(tx, input.companyId, {
    stakeholderId: input.stakeholderId,
    shareClassId: input.shareClassId,
  });

  const price =
    input.pricePerShare != null ? toDecimal(input.pricePerShare) : null;
  const amount =
    input.amount != null
      ? toDecimal(input.amount)
      : price
        ? price.mul(input.quantity.toString())
        : null;

  const draft: LedgerEntryDraft = {
    ...emptyDraft(input, input.boardApprovalDate ?? null),
    type: "ISSUANCE",
    kind: "SHARE",
    quantity: input.quantity,
    shareClassId: input.shareClassId,
    toStakeholderId: input.stakeholderId,
    pricePerShare: price,
    amount,
    fundingRoundId: input.fundingRoundId ?? null,
    investmentId: input.investmentId ?? null,
    needsCertificate: true,
  };

  const out: { shareId?: string; certificateId?: string } = {};
  const [transactionId] = await commit(
    tx,
    actor,
    [draft],
    shareCreator(
      tx,
      input.companyId,
      {
        stakeholderId: input.stakeholderId,
        shareClassId: input.shareClassId,
        quantity: input.quantity,
        pricePerShare: price,
        amount,
        currency: input.currency,
        effectiveDate: input.effectiveDate,
        boardApprovalDate: input.boardApprovalDate ?? null,
      },
      draft.key,
      out,
    ),
  );

  if (!transactionId || !out.shareId || !out.certificateId) {
    throw new Error("postIssuance: ledger entry was not created");
  }
  return {
    shareId: out.shareId,
    transactionId,
    certificateId: out.certificateId,
  };
}

/** Records a SAFE or convertible note becoming active (principal outstanding). */
export async function issueConvertible(
  tx: PrismaTransactionalClient,
  input: IssueConvertibleInput,
): Promise<{ transactionId: string }> {
  const actor = await resolveActor(tx, input);
  await assertBelongs(tx, input.companyId, {
    stakeholderId: input.stakeholderId,
    instrument: { kind: input.kind, id: input.instrumentId },
  });
  const [transactionId] = await commit(tx, actor, [
    {
      ...emptyDraft(input, input.approvalDate ?? null),
      ...instrumentLink(input.kind, input.instrumentId),
      type: "ISSUANCE",
      kind: input.kind,
      quantity: 0n,
      amount: toDecimal(input.principal),
      toStakeholderId: input.stakeholderId,
      fundingRoundId: input.fundingRoundId ?? null,
    },
  ]);
  if (!transactionId) throw new Error("issueConvertible: no entry created");
  return { transactionId };
}

/** Closes a convertible without conversion (repaid or cancelled). */
export async function closeConvertible(
  tx: PrismaTransactionalClient,
  input: CloseConvertibleInput,
): Promise<{ transactionId: string }> {
  const actor = await resolveActor(tx, input);
  await assertBelongs(tx, input.companyId, {
    stakeholderId: input.stakeholderId,
    instrument: { kind: input.kind, id: input.instrumentId },
  });
  const [transactionId] = await commit(tx, actor, [
    {
      ...emptyDraft(input, input.approvalDate ?? null),
      ...instrumentLink(input.kind, input.instrumentId),
      type: "CANCELLATION",
      kind: input.kind,
      quantity: 0n,
      amount: toDecimal(input.principal),
      fromStakeholderId: input.stakeholderId,
    },
  ]);
  if (!transactionId) throw new Error("closeConvertible: no entry created");
  return { transactionId };
}

/**
 * Converts a SAFE or note into shares: a CONVERSION entry closes the
 * instrument and a child share ISSUANCE (parentTransactionId) issues
 * `shares` of `shareClassId` under a new certificate. Reversing the
 * conversion from the Transactions screen reverses both.
 */
export async function convertConvertible(
  tx: PrismaTransactionalClient,
  input: ConvertConvertibleInput,
): Promise<ConvertConvertibleResult> {
  if (input.shares <= 0n) {
    throw new LedgerWriteError([
      {
        code: "transactions.invalid_quantity",
        message: "Converted shares must be greater than zero",
        field: "shares",
        severity: "error",
      },
    ]);
  }
  const actor = await resolveActor(tx, input);
  await assertBelongs(tx, input.companyId, {
    stakeholderId: input.stakeholderId,
    shareClassId: input.shareClassId,
    instrument: { kind: input.kind, id: input.instrumentId },
  });

  const price = toDecimal(input.pricePerShare);
  const conversionAmount = toDecimal(input.conversionAmount);
  const base = emptyDraft(input, input.approvalDate ?? null);
  const link = instrumentLink(input.kind, input.instrumentId);

  const conversion: LedgerEntryDraft = {
    ...base,
    ...link,
    key: "conversion",
    type: "CONVERSION",
    kind: input.kind,
    quantity: 0n,
    amount: conversionAmount,
    pricePerShare: price,
    fromStakeholderId: input.stakeholderId,
    fundingRoundId: input.fundingRoundId ?? null,
  };
  const issuance: LedgerEntryDraft = {
    ...base,
    key: "issuance",
    parentKey: conversion.key,
    type: "ISSUANCE",
    kind: "SHARE",
    quantity: input.shares,
    shareClassId: input.shareClassId,
    toStakeholderId: input.stakeholderId,
    pricePerShare: price,
    amount: conversionAmount,
    fundingRoundId: input.fundingRoundId ?? null,
    needsCertificate: true,
  };

  const out: { shareId?: string; certificateId?: string } = {};
  const [conversionTransactionId, issuanceTransactionId] = await commit(
    tx,
    actor,
    [conversion, issuance],
    shareCreator(
      tx,
      input.companyId,
      {
        stakeholderId: input.stakeholderId,
        shareClassId: input.shareClassId,
        quantity: input.shares,
        pricePerShare: price,
        amount: conversionAmount,
        currency: input.currency,
        effectiveDate: input.effectiveDate,
        boardApprovalDate: input.approvalDate ?? null,
      },
      issuance.key,
      out,
    ),
  );

  if (
    !conversionTransactionId ||
    !issuanceTransactionId ||
    !out.shareId ||
    !out.certificateId
  ) {
    throw new Error("convertConvertible: ledger entries were not created");
  }
  return {
    conversionTransactionId,
    issuanceTransactionId,
    shareId: out.shareId,
    certificateId: out.certificateId,
  };
}
