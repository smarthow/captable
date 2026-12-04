import { percentToFraction } from "@/lib/fundraise/format";
import { z } from "zod";
import { companyLink, mcpActorDeps } from "../actor";
import { idempotencyKeyInput } from "../idempotency";
import { CREATES_DRAFT, ToolError, defineTool } from "../types";

const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");
const Money = z
  .string()
  .regex(/^\d+(\.\d+)?$/, "A decimal string, e.g. 250000")
  .refine((v) => /[1-9]/.test(v), "Must be greater than zero");
const Percent = z
  .string()
  .regex(/^\d+(\.\d+)?$/, "A percent string, e.g. 20 for 20%")
  .refine((v) => {
    const [i = "0", f = ""] = v.split(".");
    return Number(i) < 100 || (Number(i) === 100 && /^0*$/.test(f));
  }, "Must be between 0 and 100");
const Currency = z
  .string()
  .regex(/^[A-Za-z]{3}$/, "ISO 4217, e.g. USD")
  .transform((v) => v.toUpperCase());
const toDate = (d: string) => new Date(`${d}T00:00:00.000Z`);

async function ledgerToolError(e: unknown): Promise<never> {
  const { ledgerErrorResponse } = await import(
    "@/server/transactions/issuance-sync"
  );
  const ledger = ledgerErrorResponse(e);
  if (!ledger) throw e;
  throw new ToolError(
    ledger.code === "FORBIDDEN"
      ? "forbidden"
      : ledger.code === "LEDGER_INVALID"
        ? "invalid_argument"
        : "conflict",
    ledger.message,
  );
}

export const draftSafe = defineTool({
  name: "draft_safe",
  title: "Draft SAFE",
  description:
    "Prepare a SAFE (simple agreement for future equity) for an investor as a DRAFT. A draft is not on the cap table and posts nothing to the ledger; a person issues it in the app (Fundraise › SAFEs) at the returned reviewUrl. Rates are percents (20 = 20%). Use simulate_conversion first to see how it would convert.",
  scope: "securities:write",
  permission: { subject: "securities", action: "create" },
  annotations: CREATES_DRAFT,
  sideEffects:
    "Creates one SAFE with status DRAFT and its DRAFT ledger mirror (outside the cap table and every total), and writes a `safe.created` audit entry naming the user and this client. Nothing is posted.",
  input: z.object({
    stakeholderId: z.string().min(1).max(64).describe("The investor."),
    type: z.enum(["POST_MONEY", "PRE_MONEY"]).default("POST_MONEY"),
    capital: Money.describe("Amount invested, decimal string."),
    currency: Currency.default("USD"),
    valuationCap: Money.optional().describe("Decimal string."),
    discountPercent: Percent.optional().describe("e.g. 20 for a 20% discount."),
    mfn: z.boolean().default(false).describe("Most favored nation."),
    proRata: z.boolean().default(false).describe("Pro rata rights."),
    additionalTerms: z.string().max(5000).optional(),
    issueDate: IsoDate,
    boardApprovalDate: IsoDate,
    idempotencyKey: idempotencyKeyInput,
  }),
  idempotent: true,
  output: z.object({
    safeId: z.string(),
    publicId: z.string(),
    status: z.literal("DRAFT"),
    reviewUrl: z.string().url().describe("Where a person issues the draft."),
  }),
  examples: [
    {
      title: "Draft a $250k post-money SAFE at an $8M cap",
      input: {
        stakeholderId: "stk_…",
        capital: "250000",
        valuationCap: "8000000",
        discountPercent: "20",
        issueDate: "2026-12-01",
        boardApprovalDate: "2026-11-28",
      },
      output: {},
    },
  ],
  async handler(ctx, input) {
    const { createSafe, SafeError } = await import("@/server/safes/service");
    const deps = await mcpActorDeps(ctx);
    try {
      const safe = await createSafe(
        deps,
        {
          stakeholderId: input.stakeholderId,
          type: input.type,
          // Drafts-first: MCP never issues; the app does, after review.
          status: "DRAFT",
          capital: input.capital,
          currency: input.currency,
          valuationCap: input.valuationCap ?? null,
          discountRate: input.discountPercent
            ? percentToFraction(input.discountPercent)
            : null,
          mfn: input.mfn,
          proRata: input.proRata,
          additionalTerms: input.additionalTerms ?? null,
          issueDate: toDate(input.issueDate),
          boardApprovalDate: toDate(input.boardApprovalDate),
        },
        {
          action: "safe.created",
          summary: `${deps.request.actorName} drafted a SAFE (${input.currency} ${input.capital}).`,
        },
      );
      return {
        safeId: safe.id,
        publicId: safe.publicId,
        status: "DRAFT" as const,
        reviewUrl: await companyLink(ctx, "/fundraise/safes"),
      };
    } catch (e) {
      if (e instanceof SafeError) throw new ToolError("not_found", e.message);
      return ledgerToolError(e);
    }
  },
});

export const draftConvertibleNote = defineTool({
  name: "draft_convertible_note",
  title: "Draft convertible note",
  description:
    "Prepare a convertible note for an investor as a DRAFT, using one of the company's enabled note templates. A draft is not on the cap table and posts nothing to the ledger; a person issues it in the app (Fundraise › Convertible notes) at the returned reviewUrl. Rates are percents (8 = 8% a year).",
  scope: "fundraise:write",
  permission: { subject: "fundraise", action: "create" },
  annotations: CREATES_DRAFT,
  sideEffects:
    "Creates one convertible note with status DRAFT (no ledger entry) and writes a `convertibleNote.created` audit entry naming the user and this client. Nothing is posted.",
  input: z.object({
    instrumentTemplateCode: z
      .string()
      .min(1)
      .max(100)
      .describe(
        "Code of an enabled convertible-note template; an unknown code returns the valid ones.",
      ),
    stakeholderId: z.string().min(1).max(64).describe("The investor."),
    capital: Money.describe("Principal, decimal string."),
    currency: Currency.default("USD"),
    conversionCap: Money.optional().describe("Valuation cap, decimal string."),
    discountPercent: Percent.optional().describe("e.g. 20 for 20%."),
    mfn: z.boolean().default(false),
    interestPercent: Percent.optional().describe("Annual rate, e.g. 8 for 8%."),
    interestMethod: z
      .enum(["SIMPLE", "COMPOUND"])
      .optional()
      .describe("Required with interestPercent."),
    interestAccrual: z
      .enum([
        "DAILY",
        "MONTHLY",
        "SEMI_ANNUALLY",
        "ANNUALLY",
        "YEARLY",
        "CONTINUOUSLY",
      ])
      .optional(),
    interestPaymentSchedule: z.enum(["DEFERRED", "PAY_AT_MATURITY"]).optional(),
    issueDate: IsoDate,
    boardApprovalDate: IsoDate,
    maturityDate: IsoDate.optional().describe("After issueDate."),
    additionalTerms: z.string().max(5000).optional(),
    idempotencyKey: idempotencyKeyInput,
  }),
  idempotent: true,
  output: z.object({
    noteId: z.string(),
    publicId: z.string().describe("e.g. CN-07."),
    status: z.literal("DRAFT"),
    reviewUrl: z.string().url().describe("Where a person issues the draft."),
  }),
  examples: [
    {
      title: "Draft a $100k note, 8% simple, 20% discount",
      input: {
        instrumentTemplateCode: "<from the error or the app>",
        stakeholderId: "stk_…",
        capital: "100000",
        discountPercent: "20",
        interestPercent: "8",
        interestMethod: "SIMPLE",
        issueDate: "2026-12-01",
        boardApprovalDate: "2026-11-28",
        maturityDate: "2028-12-01",
      },
      output: {},
    },
  ],
  async handler(ctx, input) {
    const { ZodConvertibleNoteFieldsSchema } = await import(
      "@/trpc/routers/convertible-note/schema"
    );
    // Same validation as the app's form (interest method, maturity order…).
    const parsed = ZodConvertibleNoteFieldsSchema.safeParse({
      instrumentTemplateCode: input.instrumentTemplateCode,
      stakeholderId: input.stakeholderId,
      capital: input.capital,
      currency: input.currency,
      conversionCap: input.conversionCap ?? null,
      discountRate: input.discountPercent ?? null,
      mfn: input.mfn,
      additionalTerms: input.additionalTerms ?? null,
      interestRate: input.interestPercent ?? null,
      interestMethod: input.interestMethod ?? null,
      interestAccrual: input.interestAccrual ?? null,
      interestPaymentSchedule: input.interestPaymentSchedule ?? null,
      issueDate: input.issueDate,
      boardApprovalDate: input.boardApprovalDate,
      maturityDate: input.maturityDate ?? null,
    });
    if (!parsed.success) {
      throw new ToolError(
        "invalid_argument",
        parsed.error.issues
          .map((i) => `${i.path.join(".")}: ${i.message}`)
          .join("; "),
      );
    }
    const { createConvertibleNote } = await import(
      "@/server/convertible-notes/service"
    );
    const { TRPCError } = await import("@trpc/server");
    try {
      const note = await createConvertibleNote(await mcpActorDeps(ctx), {
        note: parsed.data,
      });
      return {
        noteId: note.id,
        publicId: note.publicId,
        status: "DRAFT" as const,
        reviewUrl: await companyLink(ctx, "/fundraise/convertible-notes"),
      };
    } catch (e) {
      if (e instanceof TRPCError && e.code === "BAD_REQUEST") {
        if (/stakeholder/i.test(e.message)) {
          throw new ToolError("not_found", "Stakeholder not found");
        }
        const { getNoteTemplateOptions } = await import(
          "@/trpc/routers/convertible-note/helpers"
        );
        const codes = (await getNoteTemplateOptions(ctx.db, ctx.auth.companyId))
          .map((t) => t.code)
          .join(", ");
        throw new ToolError(
          "invalid_argument",
          `${e.message} Enabled templates: ${codes || "none"}.`,
        );
      }
      return ledgerToolError(e);
    }
  },
});
