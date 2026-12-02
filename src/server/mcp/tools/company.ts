import { z } from "zod";
import { READ_ONLY, ToolError, defineTool } from "../types";
import { num } from "./pagination";

export const getCompanySettings = defineTool({
  name: "get_company_settings",
  title: "Get company settings",
  description:
    "Get the connected company's profile (incorporation, address), its share classes (authorized shares, par value, preferences) and equity plans (reserved pool). Use this first to understand the company the token is bound to.",
  scope: "captable:read",
  permission: { subject: "captable", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None.",
  input: z.object({}),
  output: z.object({
    company: z.object({
      id: z.string(),
      publicId: z.string(),
      name: z.string(),
      website: z.string().nullable(),
      incorporation: z.object({
        type: z.string(),
        date: z.string().datetime(),
        country: z.string(),
        state: z.string(),
      }),
      address: z.object({
        streetAddress: z.string(),
        city: z.string(),
        state: z.string(),
        zipcode: z.string(),
        country: z.string(),
      }),
    }),
    shareClasses: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        classType: z.enum(["COMMON", "PREFERRED"]),
        authorizedShares: z.string().describe("Integer string."),
        currency: z
          .string()
          .describe("ISO 4217 currency of parValue and pricePerShare."),
        parValue: z.string().describe("Decimal string."),
        pricePerShare: z.string().describe("Decimal string."),
        votesPerShare: z.number().int(),
        seniority: z.number().int(),
        liquidationPreferenceMultiple: z.string(),
        participationCapMultiple: z.string(),
      }),
    ),
    equityPlans: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        sharesReserved: z.string().describe("Integer string."),
        shareClassId: z.string(),
      }),
    ),
  }),
  examples: [{ title: "Read the company profile", input: {}, output: {} }],
  async handler(ctx) {
    const c = await ctx.db.company.findUnique({
      where: { id: ctx.auth.companyId },
      include: {
        shareClasses: { orderBy: { idx: "asc" } },
        equityPlans: { orderBy: { createdAt: "asc" } },
      },
    });
    if (!c) throw new ToolError("not_found", "Company not found");
    return {
      company: {
        id: c.id,
        publicId: c.publicId,
        name: c.name,
        website: c.website,
        incorporation: {
          type: c.incorporationType,
          date: c.incorporationDate.toISOString(),
          country: c.incorporationCountry,
          state: c.incorporationState,
        },
        address: {
          streetAddress: c.streetAddress,
          city: c.city,
          state: c.state,
          zipcode: c.zipcode,
          country: c.country,
        },
      },
      shareClasses: c.shareClasses.map((s) => ({
        id: s.id,
        name: s.name,
        classType: s.classType,
        authorizedShares: s.initialSharesAuthorized.toString(),
        currency: s.currency,
        parValue: String(num(s.parValue)),
        pricePerShare: String(num(s.pricePerShare)),
        votesPerShare: s.votesPerShare,
        seniority: s.seniority,
        liquidationPreferenceMultiple: String(
          num(s.liquidationPreferenceMultiple),
        ),
        participationCapMultiple: String(num(s.participationCapMultiple)),
      })),
      equityPlans: c.equityPlans.map((p) => ({
        id: p.id,
        name: p.name,
        sharesReserved: p.initialSharesReserved.toString(),
        shareClassId: p.shareClassId,
      })),
    };
  },
});
