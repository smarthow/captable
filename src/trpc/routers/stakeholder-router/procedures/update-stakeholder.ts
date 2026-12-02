import { updateStakeholder } from "@/server/stakeholders/service";
import { withAccessControl } from "@/trpc/api/trpc";
import { ZodUpdateStakeholderMutationSchema } from "./../schema";

export const updateStakeholderProcedure = withAccessControl
  .meta({ policies: { stakeholder: { allow: ["update"] } } })
  .input(ZodUpdateStakeholderMutationSchema)
  .mutation(
    async ({
      ctx: {
        session,
        db,
        requestIp,
        userAgent,
        membership: { companyId },
      },
      input,
    }) => {
      try {
        const { id: stakeholderId, ...rest } = input;
        const user = session.user;

        await updateStakeholder(
          {
            db,
            actor: { type: "user", userId: user.id },
            companyId,
            request: {
              requestIp,
              userAgent,
              actorName: user.name ?? user.email ?? "A user",
            },
          },
          stakeholderId ?? "",
          rest,
        );

        return {
          success: true,
          message: "Successfully updated the stakeholder",
        };
      } catch (error) {
        console.log(error);
        return {
          success: false,
          message: "Something went up. Please try again later",
        };
      }
    },
  );
