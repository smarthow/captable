import type { TModelRound } from "@/lib/fundraise/schema";
import type { ProFormaView } from "@/lib/fundraise/types";
import type { TPrisma } from "@/server/db";
import type { FundraiseDeps } from "@/server/fundraise/service";
import { z } from "zod";
import { type McpContext, READ_ONLY, ToolError, defineTool } from "../types";

const DecimalStr = z
  .string()
  .regex(/^\d+(\.\d+)?$/, "Use a plain decimal string, e.g. 1500000.00");
const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use YYYY-MM-DD");

/** Shared round-model input (validated again by W5's ZodModelRoundSchema). */
export const RoundModelInput = z.object({
  preMoneyValuation: DecimalStr.describe(
    "Pre-money valuation in the company's functional currency.",
  ),
  newMoney: DecimalStr.describe("Total new money raised in the round."),
  targetPostPoolPct: z
    .string()
    .regex(/^0(\.\d+)?$/, "A fraction below 1, e.g. 0.10 for 10 %")
    .default("0")
    .describe(
      'Target unallocated option pool as a fraction of post-round fully diluted ("0.1" = 10 %). The top-up is created pre-money (pool shuffle). "0" keeps the current pool.',
    ),
  asOf: IsoDate.optional().describe(
    "Round date for positions and accrued interest. Defaults to today.",
  ),
  convertOutstanding: z
    .boolean()
    .default(true)
    .describe("Convert outstanding SAFEs and convertible notes in the round."),
  investors: z
    .array(
      z.object({
        stakeholderId: z
          .string()
          .max(64)
          .optional()
          .describe("Existing stakeholder; omit for a new investor."),
        label: z.string().min(1).max(120),
        amount: DecimalStr,
      }),
    )
    .max(100)
    .default([])
    .describe(
      "Optional allocation of new money; the remainder is unallocated.",
    ),
});

export type RoundModelInputT = z.infer<typeof RoundModelInput>;

/** MCP input → W5 model (W5's schema stays the single source of rules). */
export async function toModel(input: RoundModelInputT): Promise<TModelRound> {
  const { ZodModelRoundSchema } = await import("@/lib/fundraise/schema");
  const parsed = ZodModelRoundSchema.safeParse({
    ...input,
    asOf: input.asOf ? new Date(`${input.asOf}T12:00:00.000Z`) : undefined,
  });
  if (!parsed.success) {
    throw new ToolError(
      "invalid_argument",
      parsed.error.issues
        .map((i) => `${i.path.join(".") || "input"}: ${i.message}`)
        .join("; "),
    );
  }
  return parsed.data;
}

/** Fundraise service deps for a delegated MCP actor ("user X via client Y"). */
export async function fundraiseDeps(ctx: McpContext): Promise<FundraiseDeps> {
  const user = await ctx.db.user.findUnique({
    where: { id: ctx.auth.userId },
    select: { name: true, email: true },
  });
  return {
    db: ctx.db as TPrisma,
    actor: {
      type: "delegated",
      userId: ctx.auth.userId,
      clientId: ctx.auth.clientId,
      scopes: ctx.auth.scopes,
    },
    companyId: ctx.auth.companyId,
    request: {
      requestIp: "mcp",
      userAgent: `mcp:${ctx.auth.clientName}`,
      actorName: `${user?.name ?? user?.email ?? "A user"} via ${
        ctx.auth.clientName
      }`,
    },
  };
}

/** Maps W5 service errors to stable MCP tool errors. */
export async function fundraiseError(e: unknown): Promise<never> {
  const { FundraiseError } = await import("@/server/fundraise/service");
  const { ProFormaInputError } = await import("@/lib/fundraise/pro-forma");
  if (e instanceof FundraiseError) {
    const issues = e.issues.map((i) => `${i.code}: ${i.message}`).join("; ");
    const msg = issues ? `${e.message} (${issues})` : e.message;
    if (e.code === "NOT_FOUND" || e.code === "NOT_A_SCENARIO") {
      throw new ToolError("not_found", msg);
    }
    if (e.code === "BLOCKING_ISSUES") throw new ToolError("conflict", msg);
    throw new ToolError("invalid_argument", msg);
  }
  if (e instanceof ProFormaInputError || e instanceof RangeError) {
    throw new ToolError("invalid_argument", e.message);
  }
  throw e;
}

const PackWarning = z.object({
  code: z.string(),
  severity: z.enum(["error", "warning", "info"]),
  message: z.string(),
  field: z.string().optional(),
  reference: z.string().optional(),
  jurisdictionCode: z.string().optional(),
});

export const ProFormaOutput = z.object({
  currency: z.string(),
  pricePerShare: z.string().describe("Round price per share (decimal)."),
  preMoneyValuation: z.string(),
  newMoney: z.string(),
  postMoneyValuation: z.string(),
  preRoundFullyDiluted: z.string().describe("Integer string."),
  postRoundFullyDiluted: z.string().describe("Integer string."),
  poolTopUpShares: z.string(),
  newMoneyShares: z.string(),
  conversionShares: z.string(),
  unallocatedNewMoney: z.string(),
  rows: z.array(
    z.object({
      key: z.string(),
      label: z.string(),
      kind: z.enum(["existing", "pool", "converted", "new-investor"]),
      preShares: z.string(),
      postShares: z.string(),
      prePct: z.string().describe("Pre-round FD ownership fraction."),
      postPct: z.string().describe("Post-round FD ownership fraction."),
    }),
  ),
  assumptions: z.array(z.string()),
  warnings: z.array(PackWarning),
});

/** Compile-time contract with W5's view type. */
const toProFormaOutput = (v: ProFormaView): z.infer<typeof ProFormaOutput> => v;

export const listRounds = defineTool({
  name: "list_rounds",
  title: "List funding rounds",
  description:
    "List the connected company's funding rounds (closed, draft and saved scenarios), newest first, with price per share, pre/post-money valuation, amount raised, shares issued and investor count.",
  scope: "fundraise:read",
  permission: { subject: "fundraise", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None.",
  input: z.object({}),
  output: z.object({
    rounds: z.array(
      z.object({
        id: z.string(),
        name: z.string(),
        roundType: z.string().nullable(),
        status: z.enum(["SCENARIO", "DRAFT", "CLOSED", "CANCELLED"]),
        currency: z.string(),
        shareClassName: z.string().nullable(),
        closingDate: z.string().nullable(),
        pricePerShare: z.string().nullable(),
        preMoneyValuation: z.string().nullable(),
        postMoneyValuation: z.string().nullable(),
        amountRaised: z.string(),
        sharesIssued: z.string(),
        investorCount: z.number().int(),
        documentCount: z.number().int(),
      }),
    ),
  }),
  examples: [{ title: "All rounds and scenarios", input: {}, output: {} }],
  async handler(ctx) {
    const { listRounds: list } = await import("@/server/fundraise/service");
    try {
      return { rounds: await list(await fundraiseDeps(ctx)) };
    } catch (e) {
      return fundraiseError(e);
    }
  },
});

export const modelRound = defineTool({
  name: "model_round",
  title: "Model a priced round",
  description:
    "Model a priced equity round on the current cap table WITHOUT saving or issuing anything: price per share, option-pool shuffle to a target post-round pool, conversion of outstanding SAFEs/notes, new-investor shares and the pre/post fully-diluted ownership table, plus jurisdiction warnings. Same engine and modeler as the app's Investments page.",
  scope: "fundraise:read",
  permission: { subject: "fundraise", action: "read" },
  annotations: READ_ONLY,
  sideEffects: "None (pure simulation).",
  input: RoundModelInput,
  output: ProFormaOutput,
  examples: [
    {
      title: "$8M pre, $2M new money, 10 % post pool",
      input: {
        preMoneyValuation: "8000000",
        newMoney: "2000000",
        targetPostPoolPct: "0.1",
      },
      output: {},
    },
  ],
  async handler(ctx, input) {
    const { modelRound: model } = await import("@/server/fundraise/service");
    try {
      return toProFormaOutput(
        await model(await fundraiseDeps(ctx), await toModel(input)),
      );
    } catch (e) {
      return fundraiseError(e);
    }
  },
});
