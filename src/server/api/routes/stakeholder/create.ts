import { createStakeholders } from "@/server/stakeholders/service";
import { z } from "@hono/zod-openapi";
import {
  CreateStakeholderSchema,
  StakeholderSchema,
} from "../../schema/stakeholder";
import { authMiddleware, withAuthApiV1 } from "../../utils/endpoint-creator";
import { stakeholderDeps, toApiError } from "./service-deps";

const ResponseSchema = z.object({
  message: z.string(),
  data: z.array(StakeholderSchema.pick({ id: true, name: true })),
});

const ParamsSchema = z.object({
  companyId: z.string().openapi({
    param: {
      name: "companyId",
      in: "path",
    },
    description: "Company ID",
    type: "string",
    example: "clxwbok580000i7nge8nm1ry0",
  }),
});

export const create = withAuthApiV1
  .createRoute({
    method: "post",
    path: "/v1/{companyId}/stakeholders",
    summary: "Create stakeholders",
    description: "Add one or more stakeholder accounts to a company.",
    tags: ["Stakeholder"],
    middleware: [authMiddleware()],
    request: {
      params: ParamsSchema,
      body: {
        content: {
          "application/json": {
            schema: CreateStakeholderSchema,
          },
        },
      },
    },
    responses: {
      200: {
        content: {
          "application/json": {
            schema: ResponseSchema,
          },
        },
        description:
          "Confirmation of stakeholder created with relevant details.",
      },
    },
  })
  .handler(async (c) => {
    const { db, client } = c.get("services");
    const { membership } = c.get("session");
    const { requestIp, userAgent } = client as {
      requestIp: string;
      userAgent: string;
    };

    const body = c.req.valid("json");

    const stakeholders = await createStakeholders(
      stakeholderDeps({ db, membership, requestIp, userAgent }),
      body,
    ).catch(toApiError);

    const data: z.infer<typeof ResponseSchema>["data"] = stakeholders;

    return c.json(
      {
        data,
        message: "Stakeholders successfully created.",
      },
      200,
    );
  });
