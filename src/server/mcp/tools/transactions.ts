import type { LedgerRowDto } from "@/lib/transactions/dto";
import { decodeLedgerCursor } from "@/lib/transactions/ledger-query";
import { LEDGER_PAGE_SIZE_MAX } from "@/lib/transactions/schemas";
import { TRANSACTION_TYPES } from "@/lib/transactions/types";
import { z } from "zod";
import { READ_ONLY, ToolError, defineTool } from "../types";
import { nextCursorOutput } from "./pagination";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const Party = z.object({ id: z.string(), name: z.string() });

const LedgerRow = z.object({
  id: z.string(),
  type: z.enum(TRANSACTION_TYPES),
  effectiveDate: z.string().datetime(),
  approvalDate: z.string().datetime().nullable(),
  createdAt: z.string().datetime(),
  quantity: z.string().describe("Units moved, integer string."),
  pricePerShare: z.string().nullable().describe("Decimal string."),
  totalAmount: z
    .string()
    .nullable()
    .describe("quantity × pricePerShare (exact decimal string)."),
  currency: z.string().describe("ISO 4217."),
  certificateNumber: z.string().nullable(),
  cancelledCertificateNumber: z.string().nullable(),
  reversalOfId: z
    .string()
    .nullable()
    .describe("Set on a reversal entry: the entry it reverses."),
  reversedById: z
    .string()
    .nullable()
    .describe("Set on a reversed entry: the entry that reversed it."),
  security: z
    .object({ kind: z.string(), id: z.string(), label: z.string() })
    .nullable(),
  shareClass: Party.nullable(),
  equityPlan: Party.nullable(),
  from: Party.nullable().describe("null = the company (e.g. an issuance)."),
  to: Party.nullable().describe("null = the company (e.g. a cancellation)."),
  parentTransactionId: z.string().nullable(),
  document: Party.nullable(),
  createdBy: Party.nullable(),
  notes: z.string().nullable(),
});

const iso = (d: Date | null) => (d ? d.toISOString() : null);

function toRow(row: LedgerRowDto): z.infer<typeof LedgerRow> {
  return {
    ...row,
    effectiveDate: row.effectiveDate.toISOString(),
    approvalDate: iso(row.approvalDate),
    createdAt: row.createdAt.toISOString(),
  };
}

export const listTransactions = defineTool({
  name: "list_transactions",
  title: "List ledger transactions",
  description:
    "List posted entries of the connected company's append-only securities ledger (issuances, transfers, cancellations, repurchases, exercises, conversions, splits, returns to pool), newest first. Filter by type, stakeholder, share class or date range. Corrections appear as reversal entries, never edits.",
  scope: "transactions:read",
  permission: { subject: "transactions", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None.",
  input: z.object({
    types: z
      .array(z.enum(TRANSACTION_TYPES))
      .optional()
      .describe("Only these transaction types."),
    stakeholderId: z
      .string()
      .max(64)
      .optional()
      .describe("Entries where this stakeholder is sender or receiver."),
    shareClassId: z.string().max(64).optional(),
    from: IsoDate.optional().describe("Effective on or after (YYYY-MM-DD)."),
    to: IsoDate.optional().describe("Effective on or before (YYYY-MM-DD)."),
    cursor: z
      .string()
      .max(500)
      .optional()
      .describe("Opaque cursor from a previous response's nextCursor."),
    limit: z
      .number()
      .int()
      .min(1)
      .max(LEDGER_PAGE_SIZE_MAX)
      .default(25)
      .describe(`Page size (1-${LEDGER_PAGE_SIZE_MAX}, default 25).`),
  }),
  output: z.object({ items: z.array(LedgerRow), nextCursor: nextCursorOutput }),
  examples: [
    {
      title: "Transfers and cancellations this year",
      input: { types: ["TRANSFER", "CANCELLATION"], from: "2026-01-01" },
      output: {},
    },
  ],
  async handler(ctx, input) {
    if (input.cursor && !decodeLedgerCursor(input.cursor)) {
      throw new ToolError("invalid_argument", "Invalid cursor");
    }
    if (input.from && input.to && input.from > input.to) {
      throw new ToolError("invalid_argument", "from must be before to");
    }
    const { listLedger } = await import("@/server/transactions/service");
    const page = await listLedger(ctx.db, ctx.auth.companyId, {
      cursor: input.cursor ?? null,
      limit: input.limit,
      filter: {
        types: input.types,
        stakeholderId: input.stakeholderId,
        shareClassId: input.shareClassId,
        from: input.from ? new Date(`${input.from}T00:00:00.000Z`) : undefined,
        to: input.to ? new Date(`${input.to}T23:59:59.999Z`) : undefined,
      },
    });
    return { items: page.items.map(toRow), nextCursor: page.nextCursor };
  },
});

export const getTransaction = defineTool({
  name: "get_transaction",
  title: "Get ledger transaction",
  description:
    "Get one posted ledger entry of the connected company by id, including parties, security, certificate numbers, amounts and reversal links.",
  scope: "transactions:read",
  permission: { subject: "transactions", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None.",
  input: z.object({
    transactionId: z
      .string()
      .min(1)
      .max(64)
      .describe("Entry id from list_transactions."),
  }),
  output: z.object({ transaction: LedgerRow }),
  examples: [],
  async handler(ctx, input) {
    // Tenant isolation: the service filters by the token's company, so an id
    // from another company is indistinguishable from a missing one.
    const { getLedgerEntry } = await import("@/server/transactions/service");
    const row = await getLedgerEntry(
      ctx.db,
      ctx.auth.companyId,
      input.transactionId,
    );
    if (!row) {
      throw new ToolError(
        "not_found",
        `Transaction ${input.transactionId} not found`,
      );
    }
    return { transaction: toRow(row) };
  },
});
