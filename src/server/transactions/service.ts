import "server-only";

import { LedgerIntegrityError } from "@/lib/captable";
import { resolveCertificatePrefix } from "@/lib/transactions/certificates";
import type {
  LedgerPageDto,
  LedgerReferenceDataDto,
  LedgerRowDto,
  TransactionMutationResult,
} from "@/lib/transactions/dto";
import {
  LEDGER_ORDER_BY,
  buildLedgerWhere,
  decodeLedgerCursor,
  toLedgerPage,
} from "@/lib/transactions/ledger-query";
import { planFlow, planReversal } from "@/lib/transactions/plan";
import type {
  LedgerListInput,
  ReversalInput,
  TransactionFlowInput,
} from "@/lib/transactions/schemas";
import type {
  LedgerEntryDraft,
  LedgerEntryRecord,
  PlanResult,
  ValidationIssue,
} from "@/lib/transactions/types";
import { Audit } from "@/server/audit";
import type {
  PrismaTransactionalClient,
  TPrismaOrTransaction,
} from "@/server/db";
import { getPresignedGetUrl } from "@/server/file-uploads";
import type { Prisma, SecurityTransaction } from "@prisma/client";
import { allocateCertificateNumber } from "./certificates";
import { loadHoldings, toHoldingDto } from "./holdings";
import { loadLedgerContext, validateDrafts } from "./ledger-context";

/**
 * Transactions service: the single implementation behind tRPC, the REST API
 * and MCP. Callers authorize first (`authorize(actor, "transactions", …)`)
 * and pass the resolved company; every mutation writes to Audit.
 */

export interface ActorContext {
  userId: string;
  /** Member id of the user in `companyId` (recorded as createdById). */
  memberId: string;
  userName: string | null;
  companyId: string;
  requestIp: string;
  userAgent: string;
  /** e.g. "web", "api", "mcp:<client>" — recorded in the audit summary. */
  via?: string;
}

const party = { select: { id: true, name: true } } as const;

const rowInclude = {
  fromStakeholder: party,
  toStakeholder: party,
  shareClass: party,
  equityPlan: party,
  share: { select: { id: true, certificateId: true } },
  option: { select: { id: true, grantId: true } },
  document: party,
  createdBy: {
    select: { id: true, user: { select: { name: true, email: true } } },
  },
} as const;

type RowWithRelations = SecurityTransaction & {
  fromStakeholder: { id: string; name: string } | null;
  toStakeholder: { id: string; name: string } | null;
  shareClass: { id: string; name: string } | null;
  equityPlan: { id: string; name: string } | null;
  share: { id: string; certificateId: string } | null;
  option: { id: string; grantId: string } | null;
  document: { id: string; name: string } | null;
  createdBy: {
    id: string;
    user: { name: string | null; email: string | null } | null;
  } | null;
};

/**
 * Maps entry id → id of the entry reversing it. `reversalOfId` is a plain
 * unique column (no Prisma relation), so reversals are looked up explicitly.
 */
async function reversalsOf(
  tx: TPrismaOrTransaction,
  companyId: string,
  ids: readonly string[],
): Promise<Map<string, string>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.securityTransaction.findMany({
    where: { companyId, status: "POSTED", reversalOfId: { in: [...ids] } },
    select: { id: true, reversalOfId: true },
  });
  const map = new Map<string, string>();
  for (const r of rows) if (r.reversalOfId) map.set(r.reversalOfId, r.id);
  return map;
}

function toRowDto(
  row: RowWithRelations,
  reversals: Map<string, string>,
): LedgerRowDto {
  const security = row.share
    ? { kind: "SHARE", id: row.share.id, label: row.share.certificateId }
    : row.option
      ? { kind: "OPTION", id: row.option.id, label: row.option.grantId }
      : null;

  return {
    id: row.id,
    type: row.type,
    effectiveDate: row.effectiveDate,
    approvalDate: row.approvalDate ?? row.boardApprovalDate,
    createdAt: row.createdAt,
    quantity: row.quantity.toString(),
    pricePerShare: row.pricePerShare?.toString() ?? null,
    totalAmount: row.amount?.toString() ?? null,
    currency: row.currency,
    certificateNumber: row.certificateNumber,
    cancelledCertificateNumber: row.cancelledCertificateNumber,
    reversalOfId: row.reversalOfId,
    reversedById: reversals.get(row.id) ?? null,
    parentTransactionId: row.parentTransactionId,
    security,
    shareClass: row.shareClass,
    equityPlan: row.equityPlan,
    from: row.fromStakeholder,
    to: row.toStakeholder,
    document: row.document,
    createdBy: row.createdBy
      ? {
          id: row.createdBy.id,
          name:
            row.createdBy.user?.name ?? row.createdBy.user?.email ?? "Member",
        }
      : null,
    notes: row.notes,
  };
}

export async function listLedger(
  tx: TPrismaOrTransaction,
  companyId: string,
  input: LedgerListInput,
): Promise<LedgerPageDto> {
  const cursor = input.cursor ? decodeLedgerCursor(input.cursor) : null;
  const rows = (await tx.securityTransaction.findMany({
    // Only posted entries are the ledger. Non-posted rows mirror draft or
    // pending security records (issuance-sync) and are managed there.
    where: {
      AND: [
        { status: "POSTED" },
        buildLedgerWhere(
          companyId,
          input.filter,
          cursor,
        ) as Prisma.SecurityTransactionWhereInput,
      ],
    },
    orderBy: LEDGER_ORDER_BY,
    take: input.limit + 1,
    include: rowInclude,
  })) as RowWithRelations[];

  const page = toLedgerPage(rows, input.limit);
  const reversals = await reversalsOf(
    tx,
    companyId,
    page.items.map((row) => row.id),
  );
  return {
    items: page.items.map((row) => toRowDto(row, reversals)),
    nextCursor: page.nextCursor,
  };
}

export async function getLedgerEntry(
  tx: TPrismaOrTransaction,
  companyId: string,
  id: string,
): Promise<LedgerRowDto | null> {
  const row = (await tx.securityTransaction.findFirst({
    where: { id, companyId, status: "POSTED" },
    include: rowInclude,
  })) as RowWithRelations | null;
  if (!row) return null;
  return toRowDto(row, await reversalsOf(tx, companyId, [row.id]));
}

export async function getReferenceData(
  tx: TPrismaOrTransaction,
  companyId: string,
  options: { canCreate: boolean; asOf: Date },
): Promise<LedgerReferenceDataDto> {
  const [stakeholders, shareClasses, equityPlans, documents] =
    await Promise.all([
      tx.stakeholder.findMany({
        where: { companyId },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      tx.shareClass.findMany({
        where: { companyId },
        select: {
          id: true,
          name: true,
          certificatePrefix: true,
          prefix: true,
          classType: true,
        },
        orderBy: { idx: "asc" },
      }),
      tx.equityPlan.findMany({
        where: { companyId },
        select: { id: true, name: true },
        orderBy: { name: "asc" },
      }),
      options.canCreate
        ? tx.document.findMany({
            where: { companyId },
            select: { id: true, name: true },
            orderBy: { createdAt: "desc" },
            take: 200,
          })
        : Promise.resolve([]),
    ]);

  let holdings: LedgerReferenceDataDto["holdings"] = [];
  if (options.canCreate) {
    const ctx = await loadLedgerContext(tx, companyId);
    try {
      holdings = (await loadHoldings(tx, ctx, options.asOf)).map(toHoldingDto);
    } catch (error) {
      // An inconsistent ledger must not hide the ledger itself; flows just
      // have nothing to pick from until it is corrected.
      if (!(error instanceof LedgerIntegrityError)) throw error;
    }
  }

  return {
    stakeholders,
    shareClasses: shareClasses.map((c) => ({
      id: c.id,
      name: c.name,
      certificatePrefix: resolveCertificatePrefix(c),
    })),
    equityPlans,
    documents,
    holdings,
    canCreate: options.canCreate,
  };
}

const notFound = (field: string, message: string): ValidationIssue => ({
  code: "transactions.not_found",
  message,
  field,
  severity: "error",
});

const failure = (issues: ValidationIssue[]): TransactionMutationResult => ({
  success: false,
  message:
    issues.find((i) => i.severity === "error")?.message ??
    "Invalid transaction",
  issues,
});

/**
 * Serializes ledger writes per company so validation sees every prior entry.
 * Call it ONLY inside the transaction that performs the ledger write: the
 * advisory lock is transaction-scoped (released at commit/rollback) and
 * re-entrant within that transaction.
 */
export async function lockCompanyLedger(
  tx: PrismaTransactionalClient,
  companyId: string,
) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`ledger:${companyId}`}))`;
}

/**
 * Called before each entry is inserted, with the certificate allocated for
 * it (if any). May create the source record (e.g. a Share for an issuance)
 * and return its id to link on the entry, or return the certificate number
 * of an existing record to record on the entry instead.
 */
export type BeforeInsertHook = (
  draft: LedgerEntryDraft,
  certificateNumber: string | null,
) => Promise<{ shareId?: string; certificateNumber?: string } | undefined>;

async function persistDrafts(
  tx: PrismaTransactionalClient,
  actor: ActorContext,
  drafts: readonly LedgerEntryDraft[],
  action: "transaction.created" | "transaction.reversed",
  beforeInsert?: BeforeInsertHook,
) {
  const idsByKey = new Map<string, string>();
  for (const draft of drafts) {
    const certificateNumber =
      draft.needsCertificate && draft.shareClassId
        ? await allocateCertificateNumber(
            tx,
            actor.companyId,
            draft.shareClassId,
          )
        : null;
    const linked = beforeInsert
      ? await beforeInsert(draft, certificateNumber)
      : undefined;
    const storedCertificate = linked?.certificateNumber ?? certificateNumber;

    const created = await tx.securityTransaction.create({
      data: {
        companyId: actor.companyId,
        type: draft.type,
        kind: draft.kind,
        status: "POSTED",
        effectiveDate: draft.effectiveDate,
        approvalDate: draft.approvalDate,
        quantity: draft.quantity,
        pricePerShare: draft.pricePerShare,
        amount: draft.amount,
        currency: draft.currency,
        fromStakeholderId: draft.fromStakeholderId,
        toStakeholderId: draft.toStakeholderId,
        shareClassId: draft.shareClassId,
        equityPlanId: draft.equityPlanId,
        shareId: linked?.shareId ?? draft.shareId,
        optionId: draft.optionId,
        safeId: draft.safeId ?? null,
        convertibleNoteId: draft.convertibleNoteId ?? null,
        investmentId: draft.investmentId ?? null,
        fundingRoundId: draft.fundingRoundId ?? null,
        reversalOfId: draft.reversalOfId,
        parentTransactionId: draft.parentKey
          ? idsByKey.get(draft.parentKey) ?? null
          : null,
        documentId: draft.documentId,
        certificateNumber: storedCertificate,
        cancelledCertificateNumber: draft.cancelledCertificateNumber,
        createdById: actor.memberId,
        notes: draft.notes,
      },
      select: { id: true },
    });
    idsByKey.set(draft.key, created.id);

    const verb = action === "transaction.reversed" ? "reversed" : "recorded";
    await Audit.create(
      {
        action,
        companyId: actor.companyId,
        actor: { type: "user", id: actor.userId },
        context: { requestIp: actor.requestIp, userAgent: actor.userAgent },
        target: [{ type: "transaction", id: created.id }],
        summary: `${
          actor.userName ?? "A member"
        } ${verb} ${draft.type.toLowerCase()} of ${
          draft.quantity
        } ${draft.kind.toLowerCase()} units${
          storedCertificate ? ` (certificate ${storedCertificate})` : ""
        }${draft.reversalOfId ? ` reversing ${draft.reversalOfId}` : ""}${
          actor.via ? ` via ${actor.via}` : ""
        }`,
      },
      tx,
    );
  }
  return [...idsByKey.values()];
}

async function commitPlan(
  tx: PrismaTransactionalClient,
  actor: ActorContext,
  plan: PlanResult,
  ctx: Awaited<ReturnType<typeof loadLedgerContext>>,
  action: "transaction.created" | "transaction.reversed",
  message: string,
  beforeInsert?: BeforeInsertHook,
): Promise<TransactionMutationResult> {
  if (!plan.ok) return failure(plan.issues);

  const ledgerIssues = validateDrafts(ctx, plan.entries);
  if (ledgerIssues.some((i) => i.severity === "error")) {
    return failure([...ledgerIssues, ...plan.warnings]);
  }

  const transactionIds = await persistDrafts(
    tx,
    actor,
    plan.entries,
    action,
    beforeInsert,
  );
  return {
    success: true,
    message,
    transactionIds,
    warnings: [...plan.warnings, ...ledgerIssues],
  };
}

/**
 * Generic ledger writer for other modules (e.g. convertibles, rounds) that
 * build their own drafts. Runs inside the caller's DB transaction (so the
 * caller can update its source record atomically) and applies the same
 * guarantees as the Transactions flows: per-company lock, engine replay (no
 * negative positions), pack validation + authorized-shares hook, certificate
 * allocation for drafts with `needsCertificate`, and one Audit row per entry.
 * Entries are POSTED. Drafts may reference each other via `key`/`parentKey`.
 *
 * The caller must have authorized the actor (`authorize(..., "transactions"
 * or its own subject, "create", companyId)`) before calling.
 */
export async function appendLedgerEntries(
  tx: PrismaTransactionalClient,
  actor: ActorContext,
  drafts: readonly LedgerEntryDraft[],
  options: { message?: string; beforeInsert?: BeforeInsertHook } = {},
): Promise<TransactionMutationResult> {
  if (drafts.length === 0) {
    return failure([
      {
        code: "transactions.empty",
        message: "Nothing to record",
        severity: "error",
      },
    ]);
  }
  await lockCompanyLedger(tx, actor.companyId);
  const ctx = await loadLedgerContext(tx, actor.companyId);
  return commitPlan(
    tx,
    actor,
    { ok: true, entries: [...drafts], warnings: [] },
    ctx,
    drafts.some((d) => d.reversalOfId)
      ? "transaction.reversed"
      : "transaction.created",
    options.message ?? "Transaction recorded",
    options.beforeInsert,
  );
}

/**
 * Shared front half of recordFlow and previewFlow: tenant checks, the source
 * holding as of the effective date, and the plan. The caller holds the
 * ledger lock when it is going to write.
 */
async function prepareFlow(
  tx: TPrismaOrTransaction,
  companyId: string,
  input: TransactionFlowInput,
  now: Date,
): Promise<
  | { ok: false; issues: ValidationIssue[] }
  | {
      ok: true;
      plan: PlanResult;
      ctx: Awaited<ReturnType<typeof loadLedgerContext>>;
    }
> {
  const ctx = await loadLedgerContext(tx, companyId);

  const securityId =
    "shareId" in input && input.shareId
      ? input.shareId
      : "optionId" in input && input.optionId
        ? input.optionId
        : null;
  const holdings = await loadHoldings(tx, ctx, input.effectiveDate);
  const holding = holdings.find((h) => h.securityId === securityId);
  if (!holding) {
    return {
      ok: false,
      issues: [
        notFound(
          input.flow === "exercise" ? "optionId" : "shareId",
          "This security has no outstanding units as of the effective date",
        ),
      ],
    };
  }

  const checks: Promise<ValidationIssue | null>[] = [];
  if (input.flow === "transfer") {
    checks.push(
      tx.stakeholder
        .count({
          where: { id: input.toStakeholderId, companyId },
        })
        .then((n) =>
          n ? null : notFound("toStakeholderId", "Unknown stakeholder"),
        ),
    );
  }
  if (input.flow === "exercise") {
    checks.push(
      tx.shareClass
        .count({
          where: { id: input.shareClassId, companyId },
        })
        .then((n) =>
          n ? null : notFound("shareClassId", "Unknown share class"),
        ),
    );
  }
  if (input.documentId) {
    checks.push(
      tx.document
        .count({ where: { id: input.documentId, companyId } })
        .then((n) => (n ? null : notFound("documentId", "Unknown document"))),
    );
  }
  const missing = (await Promise.all(checks)).filter(
    (i): i is ValidationIssue => i !== null,
  );
  if (missing.length) return { ok: false, issues: missing };

  return { ok: true, plan: planFlow(input, holding, { now }), ctx };
}

export async function recordFlow(
  tx: PrismaTransactionalClient,
  actor: ActorContext,
  input: TransactionFlowInput,
  now: Date,
): Promise<TransactionMutationResult> {
  await lockCompanyLedger(tx, actor.companyId);
  const prepared = await prepareFlow(tx, actor.companyId, input, now);
  if (!prepared.ok) return failure(prepared.issues);
  return commitPlan(
    tx,
    actor,
    prepared.plan,
    prepared.ctx,
    "transaction.created",
    "Transaction recorded",
  );
}

export type FlowPreview =
  | {
      valid: true;
      entries: LedgerEntryDraft[];
      warnings: ValidationIssue[];
    }
  | { valid: false; issues: ValidationIssue[] };

/**
 * Dry run of recordFlow: the same tenant checks, planner and ledger
 * validation (engine replay, pack rules), but nothing is written, no lock is
 * taken and no certificate number is allocated. Callers authorize first.
 */
export async function previewFlow(
  db: TPrismaOrTransaction,
  companyId: string,
  input: TransactionFlowInput,
  now: Date,
): Promise<FlowPreview> {
  const prepared = await prepareFlow(db, companyId, input, now);
  if (!prepared.ok) return { valid: false, issues: prepared.issues };
  const { plan, ctx } = prepared;
  if (!plan.ok) return { valid: false, issues: plan.issues };
  const ledgerIssues = validateDrafts(ctx, plan.entries);
  if (ledgerIssues.some((i) => i.severity === "error")) {
    return { valid: false, issues: [...ledgerIssues, ...plan.warnings] };
  }
  return {
    valid: true,
    entries: plan.entries,
    warnings: [...plan.warnings, ...ledgerIssues],
  };
}

const recordSelect = {
  id: true,
  type: true,
  kind: true,
  effectiveDate: true,
  shareClassId: true,
  equityPlanId: true,
  shareId: true,
  optionId: true,
  fromStakeholderId: true,
  toStakeholderId: true,
  quantity: true,
  pricePerShare: true,
  amount: true,
  currency: true,
  certificateNumber: true,
  reversalOfId: true,
  parentTransactionId: true,
} as const;

type RecordRow = Omit<LedgerEntryRecord, "reversedById">;

export async function reverseEntry(
  tx: PrismaTransactionalClient,
  actor: ActorContext,
  input: ReversalInput,
  now: Date,
): Promise<TransactionMutationResult> {
  await lockCompanyLedger(tx, actor.companyId);

  const original = (await tx.securityTransaction.findFirst({
    where: {
      id: input.transactionId,
      companyId: actor.companyId,
      status: "POSTED",
    },
    select: recordSelect,
  })) as RecordRow | null;
  if (!original) {
    return failure([notFound("transactionId", "Transaction not found")]);
  }
  if (input.documentId) {
    const exists = await tx.document.count({
      where: { id: input.documentId, companyId: actor.companyId },
    });
    if (!exists) return failure([notFound("documentId", "Unknown document")]);
  }

  const children = (await tx.securityTransaction.findMany({
    where: {
      parentTransactionId: original.id,
      companyId: actor.companyId,
      status: "POSTED",
    },
    select: recordSelect,
  })) as RecordRow[];

  const reversals = await reversalsOf(tx, actor.companyId, [
    original.id,
    ...children.map((c) => c.id),
  ]);
  const toRecord = (row: RecordRow): LedgerEntryRecord => ({
    ...row,
    reversedById: reversals.get(row.id) ?? null,
  });

  const ctx = await loadLedgerContext(tx, actor.companyId);
  return commitPlan(
    tx,
    actor,
    planReversal(input, toRecord(original), children.map(toRecord), { now }),
    ctx,
    "transaction.reversed",
    "Transaction reversed",
  );
}

export async function getDocumentUrl(
  tx: TPrismaOrTransaction,
  companyId: string,
  documentId: string,
) {
  const document = await tx.document.findFirst({
    where: { id: documentId, companyId },
    select: { bucket: { select: { key: true } } },
  });
  if (!document) return null;
  const { url } = await getPresignedGetUrl(document.bucket.key);
  return { url };
}
