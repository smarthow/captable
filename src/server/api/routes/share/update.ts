import { shareIssuanceInput } from "@/server/security-mutation";
import { syncSecurityIssuance } from "@/server/transactions/ledger-writer";
import { z } from "@hono/zod-openapi";
import { ApiError } from "../../error";
import {
  assertApiSecuritiesAccess,
  withLedgerApiErrors,
} from "../../securities";

import {
  ShareSchema,
  UpdateShareSchema,
  toShareResponse,
} from "../../schema/shares";

import { authMiddleware, withAuthApiV1 } from "../../utils/endpoint-creator";

const ParamsSchema = z.object({
  id: z.string().openapi({
    param: {
      name: "id",
      in: "path",
    },
    description: "Share ID",
    type: "string",
    example: "clyabgufg004u5tbtnz0r4cax",
  }),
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

const ResponseSchema = z.object({
  message: z.string(),
  data: ShareSchema,
});

export const update = withAuthApiV1
  .createRoute({
    summary: "Update Issued Shares",
    description: "Update details of an issued share by its ID.",
    tags: ["Shares"],
    method: "patch",
    path: "/v1/{companyId}/stakeholders/{id}",
    middleware: [authMiddleware()],
    request: {
      params: ParamsSchema,
      body: {
        content: {
          "application/json": {
            schema: UpdateShareSchema,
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
        description: "Confirmation of updated issued share details.",
      },
    },
  })
  .handler(async (c) => {
    const { db, audit, client } = c.get("services");
    const { membership } = c.get("session");
    const { requestIp, userAgent } = client;
    const { id } = c.req.valid("param");

    const body = c.req.valid("json");

    const updatedShare = await db.$transaction(async (tx) => {
      await assertApiSecuritiesAccess(membership, "update", tx);
      const share = await db.share.findUnique({
        where: {
          id,
          companyId: membership.companyId,
        },
      });

      if (!share) {
        throw new ApiError({
          code: "NOT_FOUND",
          message: `No share with the provided Id ${id}`,
        });
      }

      const updatedShare = await tx.share.update({
        where: {
          id: share.id,
        },
        data: body,
      });
      // Mirrors draft issuances; posted ones can't change (409).
      await withLedgerApiErrors(() =>
        syncSecurityIssuance(
          tx,
          shareIssuanceInput(updatedShare, {
            companyId: membership.companyId,
            actorUserId: membership.userId,
            requestIp,
            userAgent,
            via: "api",
          }),
        ),
      );

      await audit.create(
        {
          action: "share.updated",
          companyId: membership.companyId,
          actor: { type: "user", id: membership.userId },
          context: {
            userAgent: userAgent,
            requestIp: requestIp,
          },
          target: [{ type: "share", id: share.id }],
          summary: `${membership.user.name} updated share the share ID ${updatedShare.id}`,
        },
        tx,
      );

      return updatedShare;
    });

    const data = toShareResponse(updatedShare);

    return c.json(
      {
        message: "Stakeholder updated successfully",
        data,
      },
      200,
    );
  });
