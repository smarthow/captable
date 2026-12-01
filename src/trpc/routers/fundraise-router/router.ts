import { FxError } from "@/lib/fundraise/money";
import { ProFormaInputError } from "@/lib/fundraise/pro-forma";
import {
  ZodModelRoundSchema,
  ZodRecordRoundSchema,
  ZodSaveScenarioSchema,
} from "@/lib/fundraise/schema";
import { ForbiddenError } from "@/lib/rbac/authorize";
import * as fundraise from "@/server/fundraise/service";
import { createTRPCRouter, withAuth } from "@/trpc/api/trpc";
import { TRPCError } from "@trpc/server";
import { z } from "zod";

export function toTRPCError(error: unknown): unknown {
  if (error instanceof ForbiddenError) {
    return new TRPCError({ code: "FORBIDDEN", message: error.message });
  }
  if (error instanceof FxError || error instanceof ProFormaInputError) {
    return new TRPCError({ code: "BAD_REQUEST", message: error.message });
  }
  if (error instanceof fundraise.FundraiseError) {
    const code =
      error.code === "BLOCKING_ISSUES"
        ? "PRECONDITION_FAILED"
        : error.code === "NOT_FOUND"
          ? "NOT_FOUND"
          : "BAD_REQUEST";
    return new TRPCError({ code, message: error.message, cause: error });
  }
  return error;
}

/**
 * Authorization happens inside the service (authorize on "fundraise"), so
 * the same checks apply to tRPC, REST and MCP callers.
 */
const fundraiseProcedure = withAuth.use(async ({ ctx, next }) => {
  const deps: fundraise.FundraiseDeps = {
    db: ctx.db,
    actor: { type: "user", userId: ctx.session.user.id },
    companyId: ctx.session.user.companyId,
    request: {
      requestIp: ctx.requestIp,
      userAgent: ctx.userAgent,
      actorName: ctx.session.user.name ?? "A member",
    },
  };
  return next({ ctx: { fundraise: deps } });
});

/** Runs a service call, translating domain errors to tRPC errors. */
async function call<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (error) {
    throw toTRPCError(error);
  }
}

export const fundraiseRouter = createTRPCRouter({
  getContext: fundraiseProcedure.query(({ ctx }) =>
    call(() => fundraise.getContext(ctx.fundraise)),
  ),
  listRounds: fundraiseProcedure.query(({ ctx }) =>
    call(() => fundraise.listRounds(ctx.fundraise)),
  ),
  listInvestments: fundraiseProcedure.query(({ ctx }) =>
    call(() => fundraise.listInvestments(ctx.fundraise)),
  ),
  previewRound: fundraiseProcedure
    .input(ZodRecordRoundSchema)
    .query(({ ctx, input }) =>
      call(() => fundraise.previewRound(ctx.fundraise, input)),
    ),
  recordRound: fundraiseProcedure
    .input(ZodRecordRoundSchema)
    .mutation(({ ctx, input }) =>
      call(() => fundraise.recordRound(ctx.fundraise, input)),
    ),
  modelRound: fundraiseProcedure
    .input(ZodModelRoundSchema)
    .query(({ ctx, input }) =>
      call(() => fundraise.modelRound(ctx.fundraise, input)),
    ),
  saveScenario: fundraiseProcedure
    .input(ZodSaveScenarioSchema)
    .mutation(({ ctx, input }) =>
      call(() => fundraise.saveScenario(ctx.fundraise, input)),
    ),
  deleteScenario: fundraiseProcedure
    .input(z.object({ roundId: z.string().min(1) }))
    .mutation(({ ctx, input }) =>
      call(() => fundraise.deleteScenario(ctx.fundraise, input.roundId)),
    ),
});
