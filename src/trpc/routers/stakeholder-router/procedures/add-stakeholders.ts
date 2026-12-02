import { createStakeholders } from "@/server/stakeholders/service";
import { withAccessControl } from "@/trpc/api/trpc";
import { ZodAddStakeholderArrayMutationSchema } from "../schema";

export const addStakeholdersProcedure = withAccessControl
  .input(ZodAddStakeholderArrayMutationSchema)
  .meta({ policies: { stakeholder: { allow: ["create"] } } })
  .mutation(
    async ({
      ctx: { db, membership, userAgent, requestIp, session },
      input,
    }) => {
      try {
        const { user } = session;
        await createStakeholders(
          {
            db,
            actor: { type: "user", userId: user.id },
            companyId: membership.companyId,
            request: {
              requestIp,
              userAgent,
              actorName: user.name ?? user.email ?? "A user",
            },
          },
          input.map(({ id: _id, ...stakeholder }) => stakeholder),
          { skipDuplicates: true },
        );

        return {
          success: true,
          message: "Stakeholders added successfully!",
        };
      } catch (_error) {
        return {
          success: false,
          message: "Oops, something went wrong. Please try again later.",
        };
      }
    },
  );
