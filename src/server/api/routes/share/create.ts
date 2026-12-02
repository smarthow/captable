import { ShareError, createShare } from "@/server/shares/service";
import { z } from "@hono/zod-openapi";
import { ApiError } from "../../error";
import { CreateShareSchema, toShareResponse } from "../../schema/shares";
import { withLedgerApiErrors } from "../../securities";

import { authMiddleware, withAuthApiV1 } from "../../utils/endpoint-creator";

const ResponseSchema = z.object({
  message: z.string(),
  data: CreateShareSchema,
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
    path: "/v1/{companyId}/shares",
    summary: "Create shares",
    description: "Issue shares to a stakeholder in a company.",
    tags: ["Shares"],
    middleware: [authMiddleware()],
    request: {
      params: ParamsSchema,
      body: {
        content: {
          "application/json": {
            schema: CreateShareSchema,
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
        description: "Confirmation of shares issued with relevant details.",
      },
    },
  })
  .handler(async (c) => {
    const { db, client } = c.get("services");
    const { membership } = c.get("session");
    const { requestIp, userAgent } = client;

    const body = c.req.valid("json");

    // The service authorizes securities:create, checks tenancy, writes the
    // Share + Audit and syncs the ISSUANCE ledger entry in one transaction.
    const { share } = await withLedgerApiErrors(() =>
      createShare(
        {
          db,
          actor: { type: "api-token", userId: membership.userId },
          companyId: membership.companyId,
          request: {
            requestIp,
            userAgent,
            actorName: membership.user.name ?? "An API client",
            via: "api",
          },
        },
        {
          ...body,
          issueDate: new Date(body.issueDate),
          boardApprovalDate: new Date(body.boardApprovalDate),
          rule144Date: body.rule144Date ? new Date(body.rule144Date) : null,
          vestingStartDate: body.vestingStartDate
            ? new Date(body.vestingStartDate)
            : null,
        },
      ).catch((error: unknown) => {
        if (error instanceof ShareError) {
          throw new ApiError({ code: "NOT_FOUND", message: error.message });
        }
        throw error;
      }),
    );

    const data = toShareResponse(share);

    return c.json({ message: "Share successfully created.", data }, 200);
  });
