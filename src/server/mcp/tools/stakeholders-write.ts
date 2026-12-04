import {
  StakeholderRelationshipEnum,
  StakeholderTypeEnum,
} from "@/prisma/enums";
import { z } from "zod";
import { mcpActorDeps } from "../actor";
import { idempotencyKeyInput } from "../idempotency";
import { ToolError, defineTool } from "../types";

const isUniqueViolation = (e: unknown) =>
  typeof e === "object" &&
  e !== null &&
  (e as { code?: string }).code === "P2002";

export const createStakeholder = defineTool({
  name: "create_stakeholder",
  title: "Create stakeholder",
  description:
    "Add a stakeholder (founder, employee, investor, advisor…) to the connected company. This only creates the person or institution; it does not issue any security or change the cap table. Emails are unique across the platform: an existing email returns a conflict, so search with list_stakeholders first.",
  scope: "stakeholders:write",
  permission: { subject: "stakeholder", action: "create" },
  annotations: {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: false,
    openWorldHint: false,
  },
  sideEffects:
    "Creates one stakeholder in the company and writes a `stakeholder.added` audit entry naming the user and this client. No securities, no ledger entries.",
  input: z.object({
    name: z.string().trim().min(1).max(200),
    email: z.string().trim().email().max(320),
    stakeholderType: z
      .enum(Object.values(StakeholderTypeEnum) as [string, ...string[]])
      .default("INDIVIDUAL"),
    currentRelationship: z
      .enum(Object.values(StakeholderRelationshipEnum) as [string, ...string[]])
      .default("EMPLOYEE")
      .describe("e.g. FOUNDER, EMPLOYEE, INVESTOR, ADVISOR, BOARD_MEMBER."),
    institutionName: z
      .string()
      .trim()
      .max(200)
      .optional()
      .describe("For INSTITUTION stakeholders."),
    streetAddress: z.string().trim().max(200).optional(),
    city: z.string().trim().max(100).optional(),
    state: z.string().trim().max(100).optional(),
    zipcode: z.string().trim().max(20).optional(),
    country: z
      .string()
      .trim()
      .length(2)
      .optional()
      .describe("ISO 3166-1 alpha-2, e.g. US, BR."),
    idempotencyKey: idempotencyKeyInput,
  }),
  idempotent: true,
  output: z.object({ stakeholderId: z.string(), name: z.string() }),
  examples: [
    {
      title: "Add an advisor",
      input: {
        name: "Grace Example",
        email: "grace@example.com",
        currentRelationship: "ADVISOR",
      },
      output: {},
    },
  ],
  async handler(ctx, input) {
    const { createStakeholders } = await import(
      "@/server/stakeholders/service"
    );
    const { idempotencyKey: _key, ...fields } = input;
    try {
      const [created] = await createStakeholders(await mcpActorDeps(ctx), [
        {
          ...fields,
          stakeholderType: fields.stakeholderType as StakeholderTypeEnum,
          currentRelationship:
            fields.currentRelationship as StakeholderRelationshipEnum,
        },
      ]);
      if (!created)
        throw new ToolError("conflict", "The stakeholder was not created");
      return { stakeholderId: created.id, name: created.name };
    } catch (e) {
      if (isUniqueViolation(e)) {
        throw new ToolError(
          "conflict",
          "A stakeholder with this email already exists; use list_stakeholders to find it",
        );
      }
      throw e;
    }
  },
});
