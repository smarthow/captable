import { generatePublicId } from "@/common/id";
import { type Actor, assertAuthorized } from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import type { TPrisma } from "@/server/db";
import {
  optionIssuance,
  syncSecurityIssuance,
} from "@/server/transactions/issuance-sync";
import type { Option, Prisma } from "@prisma/client";

/**
 * Option grants shared by tRPC and MCP (moved from the tRPC procedure, which
 * #54 wired to the ledger): one transaction with a single authorize() on
 * securities:create, tenant checks, the Option, documents, Audit and the
 * matching ISSUANCE ledger entry via issuance-sync.
 */

export interface OptionDeps {
  db: TPrisma;
  actor: Actor;
  companyId: string;
  request: {
    requestIp: string;
    userAgent: string;
    actorName: string;
    via?: string;
  };
}

export type OptionCreateInput = Omit<
  Prisma.OptionUncheckedCreateInput,
  "id" | "companyId" | "createdAt" | "updatedAt"
> & {
  documents?: ReadonlyArray<{ bucketId: string; name: string }>;
};

export class OptionError extends Error {
  constructor(
    public readonly code: "NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "OptionError";
  }
}

export function createOption(
  deps: OptionDeps,
  input: OptionCreateInput,
): Promise<Option> {
  const { db, actor, companyId, request } = deps;
  const { documents, ...data } = input;
  return db.$transaction(async (tx) => {
    const { memberId } = await assertAuthorized(
      actor,
      "securities",
      "create",
      companyId,
      { tx },
    );

    // Tenant isolation: the holder and the equity plan must be this company's.
    const [stakeholder, plan] = await Promise.all([
      tx.stakeholder.findFirst({
        where: { id: data.stakeholderId, companyId },
        select: { id: true, name: true },
      }),
      tx.equityPlan.findFirst({
        where: { id: data.equityPlanId, companyId },
        select: { id: true },
      }),
    ]);
    if (!stakeholder)
      throw new OptionError("NOT_FOUND", "Stakeholder not found");
    if (!plan) throw new OptionError("NOT_FOUND", "Equity plan not found");

    const option = await tx.option.create({ data: { ...data, companyId } });
    await syncSecurityIssuance(
      tx,
      {
        companyId,
        actorUserId: actor.userId,
        requestIp: request.requestIp,
        userAgent: request.userAgent,
        via: request.via,
      },
      { optionId: option.id },
      optionIssuance(option),
    );

    if (documents?.length) {
      await tx.document.createMany({
        data: documents.map((doc) => ({
          companyId,
          uploaderId: memberId,
          publicId: generatePublicId(),
          name: doc.name,
          bucketId: doc.bucketId,
          optionId: option.id,
        })),
        skipDuplicates: true,
      });
    }

    await Audit.create(
      {
        action: "option.created",
        companyId,
        actor: { type: "user", id: actor.userId },
        context: { requestIp: request.requestIp, userAgent: request.userAgent },
        target: [{ type: "company", id: companyId }],
        summary: `${request.actorName} added stock option for stakeholder ${stakeholder.name}`,
      },
      tx,
    );
    return option;
  });
}
