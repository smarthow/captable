import { ROUND_TYPES } from "@/lib/fundraise/schema";
import { z } from "zod";
import { idempotencyKeyInput } from "../idempotency";
import { CREATES_DRAFT, DELETES_DRAFT, defineTool } from "../types";
import {
  RoundModelInput,
  fundraiseDeps,
  fundraiseError,
  toModel,
} from "./fundraise";

export const saveRoundScenario = defineTool({
  name: "save_round_scenario",
  title: "Save round scenario (draft)",
  description:
    "Save a modeled priced round as a SCENARIO on the connected company's Investments page, so people can review it in the app. Nothing is issued and the cap table does not change; recording the actual round is a separate, human action in the app. Takes the same inputs as model_round, plus a name. Run model_round first to show the user the numbers.",
  scope: "fundraise:write",
  permission: { subject: "fundraise", action: "create" },
  annotations: CREATES_DRAFT,
  sideEffects:
    "Creates one funding round with status SCENARIO (no shares issued, no ledger entries) and writes a `fundingRound.scenario-saved` audit entry naming the user and this client.",
  input: z.object({
    name: z
      .string()
      .trim()
      .min(1)
      .max(120)
      .describe("Scenario name shown in the app."),
    roundType: z.enum(ROUND_TYPES).default("OTHER"),
    model: RoundModelInput,
    idempotencyKey: idempotencyKeyInput,
  }),
  idempotent: true,
  output: z.object({
    roundId: z.string(),
    status: z.literal("SCENARIO"),
    nextStep: z.string(),
  }),
  examples: [
    {
      title: "Save a seed scenario",
      input: {
        name: "Seed at $8M pre",
        roundType: "SEED",
        model: { preMoneyValuation: "8000000", newMoney: "2000000" },
      },
      output: {},
    },
  ],
  async handler(ctx, input) {
    const { saveScenario } = await import("@/server/fundraise/service");
    try {
      const { roundId } = await saveScenario(await fundraiseDeps(ctx), {
        name: input.name,
        roundType: input.roundType,
        model: await toModel(input.model),
      });
      return {
        roundId,
        status: "SCENARIO" as const,
        nextStep:
          "Review it under Fundraise › Investments in the app. Recording the round (issuing shares) can only be done there.",
      };
    } catch (e) {
      return fundraiseError(e);
    }
  },
});

export const deleteRoundScenario = defineTool({
  name: "delete_round_scenario",
  title: "Delete round scenario",
  description:
    "Delete a saved round SCENARIO of the connected company. Only scenarios can be deleted; recorded rounds are corrected through the ledger in the app.",
  scope: "fundraise:write",
  permission: { subject: "fundraise", action: "delete" },
  annotations: DELETES_DRAFT,
  sideEffects:
    "Deletes one SCENARIO funding round and writes a `fundingRound.scenario-deleted` audit entry. Never touches recorded rounds or the ledger.",
  input: z.object({
    roundId: z
      .string()
      .min(1)
      .max(64)
      .describe("Scenario id from list_rounds."),
  }),
  output: z.object({ deleted: z.literal(true), roundId: z.string() }),
  examples: [],
  async handler(ctx, input) {
    const { deleteScenario } = await import("@/server/fundraise/service");
    try {
      await deleteScenario(await fundraiseDeps(ctx), input.roundId);
      return { deleted: true as const, roundId: input.roundId };
    } catch (e) {
      return fundraiseError(e);
    }
  },
});
