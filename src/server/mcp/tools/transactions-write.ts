import { TRANSACTION_TYPES } from "@/lib/transactions/types";
import { z } from "zod";
import { companyLink } from "../actor";
import { ToolError, defineTool } from "../types";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const Party = z.object({ id: z.string(), name: z.string() }).nullable();
const Issue = z.object({
  code: z.string(),
  message: z.string(),
  field: z.string().nullable(),
  severity: z.enum(["error", "warning", "info"]),
});

const PlannedEntry = z.object({
  type: z.enum(TRANSACTION_TYPES),
  kind: z.string().describe("Security kind, e.g. SHARE or OPTION."),
  effectiveDate: z.string().describe("YYYY-MM-DD."),
  from: Party.describe("Debited holder; null = the company."),
  to: Party.describe("Credited holder; null = the company."),
  shareId: z.string().nullable(),
  optionId: z.string().nullable(),
  shareClassId: z.string().nullable(),
  quantity: z.string().describe("Integer string."),
  pricePerShare: z.string().nullable().describe("Decimal string."),
  amount: z.string().nullable().describe("quantity × price, decimal string."),
  currency: z.string(),
  issuesCertificate: z
    .boolean()
    .describe("A new certificate number is allocated when recorded."),
  cancelledCertificateNumber: z.string().nullable(),
  derivedFromPrevious: z
    .boolean()
    .describe(
      "Derived from another entry of this plan (e.g. exercise → issuance).",
    ),
});

type Issue = z.infer<typeof Issue>;
const toIssue = (i: {
  code: string;
  message: string;
  field?: string;
  severity: Issue["severity"];
}): Issue => ({
  code: i.code,
  message: i.message,
  field: i.field ?? null,
  severity: i.severity,
});

export const recordTransaction = defineTool({
  name: "record_transaction",
  title: "Preview a ledger transaction",
  description:
    "Dry run of a ledger transaction (transfer, cancellation, repurchase or option exercise): validates it exactly as the app would (holdings as of the effective date, engine replay, jurisdiction rules) and returns the entries it would post, or the issues blocking it. NOTHING is recorded: the ledger is append-only and only a person commits transactions, in the app at the returned reviewUrl (Securities › Transactions). Use list_securities for share and option ids.",
  scope: "transactions:write",
  permission: { subject: "transactions", action: "create" },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  },
  sideEffects:
    "None: a preview. Nothing is written to the ledger or the audit log, no lock is taken and no certificate number is allocated.",
  input: z.object({
    flow: z.enum(["transfer", "cancellation", "repurchase", "exercise"]),
    shareId: z
      .string()
      .max(64)
      .optional()
      .describe(
        "Source share: transfer, repurchase, or cancellation of shares.",
      ),
    optionId: z
      .string()
      .max(64)
      .optional()
      .describe("Source option grant: exercise, or cancellation of options."),
    toStakeholderId: z
      .string()
      .max(64)
      .optional()
      .describe("Transfer: the receiving stakeholder."),
    shareClassId: z
      .string()
      .max(64)
      .optional()
      .describe("Exercise: the share class of the issued shares."),
    quantity: z.string().regex(/^[1-9]\d*$/, "A positive integer string"),
    pricePerShare: z
      .string()
      .regex(/^\d+(\.\d{1,10})?$/, "A decimal string")
      .optional()
      .describe("Transfer (optional) or repurchase (required)."),
    effectiveDate: IsoDate,
    approvalDate: IsoDate,
    documentId: z.string().max(64).optional(),
    notes: z.string().max(2000).optional(),
  }),
  output: z.object({
    preview: z.literal(true).describe("Always true: nothing was recorded."),
    valid: z.boolean(),
    entries: z
      .array(PlannedEntry)
      .describe("What would be posted (empty when invalid)."),
    issues: z.array(Issue).describe("Blocking errors (empty when valid)."),
    warnings: z.array(Issue),
    reviewUrl: z
      .string()
      .url()
      .describe("Where a person records the transaction."),
  }),
  examples: [
    {
      title: "Would this secondary transfer be valid?",
      input: {
        flow: "transfer",
        shareId: "shr_…",
        toStakeholderId: "stk_…",
        quantity: "5000",
        pricePerShare: "1.25",
        effectiveDate: "2026-12-01",
        approvalDate: "2026-11-28",
      },
      output: {},
    },
  ],
  async handler(ctx, input) {
    const schemas = await import("@/lib/transactions/schemas");
    // Same schemas as the app's Transactions form, per flow so errors name
    // the missing field (a union only says "invalid input").
    const schema = {
      transfer: schemas.TransferInputSchema,
      cancellation: schemas.CancellationInputSchema,
      repurchase: schemas.RepurchaseInputSchema,
      exercise: schemas.ExerciseInputSchema,
    }[input.flow];
    const parsed = schema.safeParse(input);
    if (!parsed.success) {
      throw new ToolError(
        "invalid_argument",
        `Invalid ${input.flow}: ${parsed.error.issues
          .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
          .join("; ")}`,
      );
    }
    const { previewFlow } = await import("@/server/transactions/service");
    const preview = await previewFlow(
      ctx.db,
      ctx.auth.companyId,
      parsed.data,
      new Date(),
    );
    const reviewUrl = await companyLink(ctx, "/securities/transactions");
    if (!preview.valid) {
      return {
        preview: true as const,
        valid: false,
        entries: [],
        issues: preview.issues
          .filter((i) => i.severity === "error")
          .map(toIssue),
        warnings: preview.issues
          .filter((i) => i.severity !== "error")
          .map(toIssue),
        reviewUrl,
      };
    }

    const ids = new Set<string>();
    for (const e of preview.entries) {
      if (e.fromStakeholderId) ids.add(e.fromStakeholderId);
      if (e.toStakeholderId) ids.add(e.toStakeholderId);
    }
    const people = await ctx.db.stakeholder.findMany({
      where: { id: { in: [...ids] }, companyId: ctx.auth.companyId },
      select: { id: true, name: true },
    });
    const party = (id: string | null) =>
      id ? people.find((p) => p.id === id) ?? { id, name: id } : null;

    return {
      preview: true as const,
      valid: true,
      entries: preview.entries.map((e) => ({
        type: e.type,
        kind: e.kind,
        effectiveDate: e.effectiveDate.toISOString().slice(0, 10),
        from: party(e.fromStakeholderId),
        to: party(e.toStakeholderId),
        shareId: e.shareId,
        optionId: e.optionId,
        shareClassId: e.shareClassId,
        quantity: e.quantity.toString(),
        pricePerShare: e.pricePerShare?.toString() ?? null,
        amount: e.amount?.toString() ?? null,
        currency: e.currency,
        issuesCertificate: e.needsCertificate,
        cancelledCertificateNumber: e.cancelledCertificateNumber,
        derivedFromPrevious: e.parentKey !== null,
      })),
      issues: [],
      warnings: preview.warnings.map(toIssue),
      reviewUrl,
    };
  },
});
