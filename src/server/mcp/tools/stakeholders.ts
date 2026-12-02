import { z } from "zod";
import { READ_ONLY, ToolError, defineTool } from "../types";
import {
  nextCursorOutput,
  pageArgs,
  paginationInput,
  toPage,
} from "./pagination";

const StakeholderSummary = z.object({
  id: z.string(),
  name: z.string(),
  email: z.string(),
  institutionName: z.string().nullable(),
  stakeholderType: z.enum(["INDIVIDUAL", "INSTITUTION"]),
  currentRelationship: z
    .string()
    .describe("e.g. FOUNDER, EMPLOYEE, INVESTOR, ADVISOR"),
  createdAt: z.string().datetime(),
});

const summarySelect = {
  id: true,
  name: true,
  email: true,
  institutionName: true,
  stakeholderType: true,
  currentRelationship: true,
  createdAt: true,
} as const;

export const listStakeholders = defineTool({
  name: "list_stakeholders",
  title: "List stakeholders",
  description:
    "List the stakeholders (founders, employees, investors, advisors…) of the connected company, oldest first. Supports a case-insensitive search on name or email and cursor pagination.",
  scope: "stakeholders:read",
  permission: { subject: "stakeholder", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None.",
  input: z.object({
    query: z
      .string()
      .trim()
      .min(1)
      .max(100)
      .optional()
      .describe("Filter by name or email (case-insensitive substring)."),
    ...paginationInput,
  }),
  output: z.object({
    items: z.array(StakeholderSummary),
    nextCursor: nextCursorOutput,
  }),
  examples: [
    {
      title: "First page of stakeholders",
      input: { limit: 2 },
      output: { nextCursor: null },
    },
  ],
  async handler(ctx, input) {
    const rows = await ctx.db.stakeholder.findMany({
      where: {
        companyId: ctx.auth.companyId,
        ...(input.query
          ? {
              OR: [
                { name: { contains: input.query, mode: "insensitive" } },
                { email: { contains: input.query, mode: "insensitive" } },
              ],
            }
          : {}),
      },
      select: summarySelect,
      ...pageArgs(input.cursor, input.limit),
    });
    const page = toPage(rows, input.limit);
    return {
      items: page.items.map((s) => ({
        ...s,
        createdAt: s.createdAt.toISOString(),
      })),
      nextCursor: page.nextCursor,
    };
  },
});

export const getStakeholder = defineTool({
  name: "get_stakeholder",
  title: "Get stakeholder",
  description:
    "Get one stakeholder of the connected company with contact details and a count of the securities they hold.",
  scope: "stakeholders:read",
  permission: { subject: "stakeholder", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None.",
  input: z.object({
    stakeholderId: z
      .string()
      .min(1)
      .max(64)
      .describe("Stakeholder id from list_stakeholders."),
  }),
  output: z.object({
    stakeholder: StakeholderSummary.extend({
      address: z.object({
        streetAddress: z.string().nullable(),
        city: z.string().nullable(),
        state: z.string().nullable(),
        zipcode: z.string().nullable(),
        country: z.string(),
      }),
    }),
    holdings: z.object({
      shares: z.number().int(),
      options: z.number().int(),
      safes: z.number().int(),
      convertibleNotes: z.number().int(),
    }),
  }),
  examples: [],
  async handler(ctx, input) {
    const s = await ctx.db.stakeholder.findFirst({
      // Tenant isolation: an id from another company is indistinguishable from a missing one.
      where: { id: input.stakeholderId, companyId: ctx.auth.companyId },
      select: {
        ...summarySelect,
        streetAddress: true,
        city: true,
        state: true,
        zipcode: true,
        country: true,
        _count: {
          select: {
            shares: true,
            options: true,
            safes: true,
            convertibleNotes: true,
          },
        },
      },
    });
    if (!s)
      throw new ToolError(
        "not_found",
        `Stakeholder ${input.stakeholderId} not found`,
      );
    const {
      streetAddress,
      city,
      state,
      zipcode,
      country,
      _count,
      createdAt,
      ...rest
    } = s;
    return {
      stakeholder: {
        ...rest,
        createdAt: createdAt.toISOString(),
        address: { streetAddress, city, state, zipcode, country },
      },
      holdings: {
        shares: _count.shares,
        options: _count.options,
        safes: _count.safes,
        convertibleNotes: _count.convertibleNotes,
      },
    };
  },
});
