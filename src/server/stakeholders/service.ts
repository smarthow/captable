import { type Actor, assertAuthorized } from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import type { TPrisma } from "@/server/db";
import type { Prisma } from "@prisma/client";

/**
 * Stakeholder writes shared by tRPC, the REST API and MCP. Every entry point
 * authorizes with `authorize()` (inside the transaction) and writes one Audit
 * row per affected stakeholder.
 */

export interface StakeholderDeps {
  db: TPrisma;
  actor: Actor;
  companyId: string;
  request: {
    requestIp: string;
    userAgent: string;
    /** Shown in audit summaries, e.g. "Ana Lima" or "Ana Lima via Claude". */
    actorName: string;
  };
}

export type StakeholderCreateInput = Omit<
  Prisma.StakeholderCreateManyInput,
  "companyId" | "id"
>;

export type StakeholderUpdateInput = Omit<
  Prisma.StakeholderUncheckedUpdateInput,
  "id" | "companyId" | "createdAt" | "updatedAt"
>;

export class StakeholderError extends Error {
  constructor(
    public readonly code: "NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "StakeholderError";
  }
}

const auditBase = (deps: StakeholderDeps) => ({
  companyId: deps.companyId,
  actor: { type: "user" as const, id: deps.actor.userId },
  context: {
    requestIp: deps.request.requestIp,
    userAgent: deps.request.userAgent,
  },
});

/**
 * Creates stakeholders in the company. With `skipDuplicates`, rows whose
 * unique email already exists are skipped (and not returned); otherwise a
 * duplicate fails the whole batch.
 */
export function createStakeholders(
  deps: StakeholderDeps,
  inputs: readonly StakeholderCreateInput[],
  options: { skipDuplicates?: boolean } = {},
): Promise<Array<{ id: string; name: string }>> {
  return deps.db.$transaction(async (tx) => {
    await assertAuthorized(
      deps.actor,
      "stakeholder",
      "create",
      deps.companyId,
      {
        tx,
      },
    );
    const created = await tx.stakeholder.createManyAndReturn({
      data: inputs.map((input) => ({ ...input, companyId: deps.companyId })),
      skipDuplicates: options.skipDuplicates ?? false,
      select: { id: true, name: true },
    });
    for (const stakeholder of created) {
      await Audit.create(
        {
          ...auditBase(deps),
          action: "stakeholder.added",
          target: [{ type: "stakeholder", id: stakeholder.id }],
          summary: `${deps.request.actorName} added the stakeholder ${stakeholder.name}`,
        },
        tx,
      );
    }
    return created;
  });
}

/** Updates one stakeholder of the company (NOT_FOUND for other tenants' ids). */
export function updateStakeholder(
  deps: StakeholderDeps,
  stakeholderId: string,
  data: StakeholderUpdateInput,
) {
  return deps.db.$transaction(async (tx) => {
    await assertAuthorized(
      deps.actor,
      "stakeholder",
      "update",
      deps.companyId,
      {
        tx,
      },
    );
    const existing = await tx.stakeholder.findFirst({
      where: { id: stakeholderId, companyId: deps.companyId },
      select: { id: true },
    });
    if (!existing) {
      throw new StakeholderError(
        "NOT_FOUND",
        "No stakeholder with the provided id",
      );
    }
    const updated = await tx.stakeholder.update({
      where: { id: existing.id },
      data,
    });
    await Audit.create(
      {
        ...auditBase(deps),
        action: "stakeholder.updated",
        target: [{ type: "stakeholder", id: updated.id }],
        summary: `${deps.request.actorName} updated the stakeholder ${updated.name}`,
      },
      tx,
    );
    return updated;
  });
}
