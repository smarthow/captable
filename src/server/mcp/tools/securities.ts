import { z } from "zod";
import { READ_ONLY, ToolError, defineTool } from "../types";
import {
  nextCursorOutput,
  num,
  pageArgs,
  paginationInput,
  toPage,
} from "./pagination";

const SECURITY_TYPES = ["share", "option", "safe", "convertible_note"] as const;

const Security = z.object({
  id: z.string(),
  type: z.enum(SECURITY_TYPES),
  identifier: z
    .string()
    .describe(
      "Certificate id (shares), grant id (options) or public id (SAFEs, notes).",
    ),
  status: z.string(),
  stakeholder: z.object({ id: z.string(), name: z.string() }),
  issueDate: z.string().datetime(),
  quantity: z
    .string()
    .nullable()
    .describe(
      "Number of shares/options as an integer string; null for SAFEs and notes.",
    ),
  amount: z
    .string()
    .nullable()
    .describe("Invested capital for SAFEs and notes, as a decimal string."),
  currency: z
    .string()
    .describe(
      "ISO 4217 currency of `amount` and `pricePerShare`, as stored on the record. Never add amounts across currencies.",
    ),
  pricePerShare: z
    .string()
    .nullable()
    .describe(
      "Price per share (shares) or exercise price (options), decimal string.",
    ),
  instrument: z
    .string()
    .nullable()
    .describe(
      "Share class name (shares), equity plan name (options), or SAFE/note type.",
    ),
});

type SecurityOut = z.infer<typeof Security>;

export const listSecurities = defineTool({
  name: "list_securities",
  title: "List securities",
  description:
    "List issued securities of one type (shares, options, SAFEs or convertible notes) in the connected company, optionally for a single stakeholder. Amounts are decimal strings, never floats.",
  scope: "securities:read",
  permission: { subject: "securities", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None.",
  input: z.object({
    type: z.enum(SECURITY_TYPES).describe("Which kind of security to list."),
    stakeholderId: z
      .string()
      .max(64)
      .optional()
      .describe("Only securities held by this stakeholder."),
    ...paginationInput,
  }),
  output: z.object({ items: z.array(Security), nextCursor: nextCursorOutput }),
  examples: [
    {
      title: "First 10 share certificates",
      input: { type: "share", limit: 10 },
      output: {},
    },
  ],
  async handler(ctx, input) {
    const where = {
      companyId: ctx.auth.companyId,
      ...(input.stakeholderId ? { stakeholderId: input.stakeholderId } : {}),
    };
    const page = pageArgs(input.cursor, input.limit);
    const holder = { select: { id: true, name: true } } as const;

    let items: SecurityOut[];
    let rows: { id: string }[];
    switch (input.type) {
      case "share": {
        const r = await ctx.db.share.findMany({
          where,
          ...page,
          include: {
            stakeholder: holder,
            shareClass: { select: { name: true } },
          },
        });
        rows = r;
        items = r.map((s) => ({
          id: s.id,
          type: "share",
          identifier: s.certificateId,
          status: s.status,
          stakeholder: s.stakeholder,
          issueDate: s.issueDate.toISOString(),
          quantity: num(s.quantity),
          amount: num(s.capitalContribution),
          currency: s.currency,
          pricePerShare: num(s.pricePerShare),
          instrument: s.shareClass.name,
        }));
        break;
      }
      case "option": {
        const r = await ctx.db.option.findMany({
          where,
          ...page,
          include: {
            stakeholder: holder,
            equityPlan: { select: { name: true } },
          },
        });
        rows = r;
        items = r.map((o) => ({
          id: o.id,
          type: "option",
          identifier: o.grantId,
          status: o.status,
          stakeholder: o.stakeholder,
          issueDate: o.issueDate.toISOString(),
          quantity: num(o.quantity),
          amount: null,
          currency: o.currency,
          pricePerShare: num(o.exercisePrice),
          instrument: o.equityPlan.name,
        }));
        break;
      }
      case "safe": {
        const r = await ctx.db.safe.findMany({
          where,
          ...page,
          include: { stakeholder: holder },
        });
        rows = r;
        items = r.map((s) => ({
          id: s.id,
          type: "safe",
          identifier: s.publicId,
          status: s.status,
          stakeholder: s.stakeholder,
          issueDate: s.issueDate.toISOString(),
          quantity: null,
          amount: num(s.capital),
          currency: s.currency,
          pricePerShare: null,
          instrument: `${s.type} SAFE`,
        }));
        break;
      }
      case "convertible_note": {
        const r = await ctx.db.convertibleNote.findMany({
          where,
          ...page,
          include: { stakeholder: holder },
        });
        rows = r;
        items = r.map((n) => ({
          id: n.id,
          type: "convertible_note",
          identifier: n.publicId,
          status: n.status,
          stakeholder: n.stakeholder,
          issueDate: n.issueDate.toISOString(),
          quantity: null,
          amount: num(n.capital),
          currency: n.currency,
          pricePerShare: null,
          instrument: n.type,
        }));
        break;
      }
      default:
        throw new ToolError("invalid_argument", "Unknown security type");
    }
    const { nextCursor } = toPage(rows, input.limit);
    return { items: items.slice(0, input.limit), nextCursor };
  },
});
