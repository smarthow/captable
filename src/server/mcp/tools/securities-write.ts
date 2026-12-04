import { ShareLegendsEnum } from "@/prisma/enums";
import { z } from "zod";
import { companyLink, mcpActorDeps } from "../actor";
import { idempotencyKeyInput } from "../idempotency";
import { CREATES_DRAFT, ToolError, defineTool } from "../types";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const DecimalString = z
  .string()
  .regex(/^\d+(\.\d+)?$/, "A non-negative decimal string, e.g. 0.0001");
const toDate = (d: string) => new Date(`${d}T00:00:00.000Z`);

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" &&
  e !== null &&
  (e as { code?: string }).code === "P2002";

/** Maps shared-service failures to tool errors (anything else is a bug). */
async function securitiesError(e: unknown): Promise<never> {
  const { ShareError } = await import("@/server/shares/service");
  if (e instanceof ShareError) throw new ToolError("not_found", e.message);
  const { ledgerErrorResponse } = await import(
    "@/server/transactions/issuance-sync"
  );
  const ledger = ledgerErrorResponse(e);
  if (ledger) {
    const code =
      ledger.code === "FORBIDDEN"
        ? "forbidden"
        : ledger.code === "LEDGER_INVALID"
          ? "invalid_argument"
          : "conflict";
    throw new ToolError(code, ledger.message);
  }
  throw e;
}

export const draftIssuance = defineTool({
  name: "draft_issuance",
  title: "Draft share issuance",
  description:
    "Prepare a share issuance for a stakeholder as a DRAFT. A draft is not on the cap table and posts nothing to the ledger; a person with the right role reviews and issues it in the app (Securities › Shares), at the returned reviewUrl. Use list_stakeholders and get_cap_table (share classes) for the ids.",
  scope: "securities:write",
  permission: { subject: "securities", action: "create" },
  annotations: CREATES_DRAFT,
  sideEffects:
    "Creates one Share with status DRAFT and its DRAFT ledger mirror (outside the cap table and every total), and writes a `share.created` audit entry naming the user and this client. Nothing is posted.",
  input: z.object({
    stakeholderId: z.string().min(1).max(64),
    shareClassId: z.string().min(1).max(64),
    certificateId: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .describe("Certificate label, unique within the company, e.g. CS-0042."),
    quantity: z
      .string()
      .regex(/^[1-9]\d*$/, "A positive integer string")
      .describe("Number of shares, integer string."),
    pricePerShare: DecimalString.optional().describe("Decimal string."),
    capitalContribution: DecimalString.optional().describe(
      "Cash paid, decimal string.",
    ),
    currency: z
      .string()
      .length(3)
      .optional()
      .describe("ISO 4217; defaults to the share class currency."),
    issueDate: IsoDate,
    boardApprovalDate: IsoDate,
    vestingStartDate: IsoDate.optional(),
    vestingMonths: z.number().int().min(0).max(240).default(0),
    cliffMonths: z.number().int().min(0).max(240).default(0),
    companyLegends: z
      .array(z.enum(Object.values(ShareLegendsEnum) as [string, ...string[]]))
      .max(3)
      .default([]),
    idempotencyKey: idempotencyKeyInput,
  }),
  idempotent: true,
  output: z.object({
    shareId: z.string(),
    certificateId: z.string(),
    status: z.literal("DRAFT"),
    ledgerTransactionId: z
      .string()
      .describe("The DRAFT ledger mirror; becomes POSTED when issued."),
    reviewUrl: z.string().url().describe("Where a person issues the draft."),
  }),
  examples: [
    {
      title: "Draft 10,000 common shares for a new hire",
      input: {
        stakeholderId: "stk_…",
        shareClassId: "cls_…",
        certificateId: "CS-0042",
        quantity: "10000",
        pricePerShare: "0.0001",
        issueDate: "2026-12-01",
        boardApprovalDate: "2026-11-28",
        vestingStartDate: "2026-12-01",
        vestingMonths: 48,
        cliffMonths: 12,
      },
      output: {},
    },
  ],
  async handler(ctx, input) {
    if (input.cliffMonths > input.vestingMonths) {
      throw new ToolError(
        "invalid_argument",
        "cliffMonths cannot exceed vestingMonths",
      );
    }
    const { createShare } = await import("@/server/shares/service");
    try {
      const { share, ledger } = await createShare(await mcpActorDeps(ctx), {
        stakeholderId: input.stakeholderId,
        shareClassId: input.shareClassId,
        certificateId: input.certificateId,
        // Drafts-first: MCP never issues; the app does, after review.
        status: "DRAFT",
        quantity: BigInt(input.quantity),
        pricePerShare: input.pricePerShare ?? null,
        capitalContribution: input.capitalContribution ?? null,
        currency: input.currency,
        issueDate: toDate(input.issueDate),
        boardApprovalDate: toDate(input.boardApprovalDate),
        vestingStartDate: input.vestingStartDate
          ? toDate(input.vestingStartDate)
          : null,
        vestingMonths: input.vestingMonths,
        cliffMonths: input.cliffMonths,
        companyLegends: input.companyLegends as ShareLegendsEnum[],
      });
      return {
        shareId: share.id,
        certificateId: share.certificateId,
        status: "DRAFT" as const,
        ledgerTransactionId: ledger.transactionId,
        reviewUrl: await companyLink(ctx, "/securities/shares"),
      };
    } catch (e) {
      if (e instanceof ToolError) throw e;
      if (isUniqueViolation(e)) {
        throw new ToolError(
          "conflict",
          `Certificate ${input.certificateId} already exists in this company`,
        );
      }
      return securitiesError(e);
    }
  },
});
