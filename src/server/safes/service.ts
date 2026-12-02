import { generatePublicId } from "@/common/id";
import { type Actor, assertAuthorized } from "@/lib/rbac/authorize";
import { Audit } from "@/server/audit";
import type { PrismaTransactionalClient, TPrisma } from "@/server/db";
import {
  safeIssuance,
  syncSecurityIssuance,
} from "@/server/transactions/issuance-sync";
import type { Prisma, Safe } from "@prisma/client";

/**
 * SAFE writes shared by tRPC and MCP (moved from the tRPC procedures, which
 * #54 wired to the ledger). `insertSafe` runs inside the caller's transaction
 * so the e-sign flow (create-safe) can create its template in the same
 * transaction; `createSafe` adds the single authorize() and its own
 * transaction for callers without extra orchestration.
 */

export interface SafeDeps {
  db: TPrisma;
  actor: Actor;
  companyId: string;
  request: {
    requestIp: string;
    userAgent: string;
    /** For audit summaries, e.g. "Ana Lima" or "Ana Lima via Claude". */
    actorName: string;
    /** Ledger audit channel, e.g. "api" or "mcp:<client>". */
    via?: string;
  };
}

export type SafeCreateInput = Omit<
  Prisma.SafeUncheckedCreateInput,
  "id" | "companyId" | "publicId" | "createdAt" | "updatedAt"
> & {
  documents?: ReadonlyArray<{ bucketId: string; name: string }>;
};

export class SafeError extends Error {
  constructor(
    public readonly code: "NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "SafeError";
  }
}

/**
 * Inserts a SAFE, its documents, Audit and the matching ISSUANCE ledger entry
 * (DRAFT/PENDING → mirror; POSTED → ledger writer). The caller must already
 * have authorized `securities:create` in the same transaction.
 */
export async function insertSafe(
  tx: PrismaTransactionalClient,
  deps: Omit<SafeDeps, "db">,
  input: SafeCreateInput,
  audit: {
    action: "safe.created" | "safe.imported";
    summary: string;
    uploaderMemberId?: string;
  },
): Promise<Safe> {
  const { companyId, actor, request } = deps;
  const { documents, ...data } = input;

  // Tenant isolation: the investor must belong to this company.
  const stakeholder = await tx.stakeholder.findFirst({
    where: { id: data.stakeholderId, companyId },
    select: { id: true },
  });
  if (!stakeholder) throw new SafeError("NOT_FOUND", "Stakeholder not found");

  const safe = await tx.safe.create({
    data: { ...data, publicId: generatePublicId(), companyId },
  });
  await syncSecurityIssuance(
    tx,
    {
      companyId,
      actorUserId: actor.userId,
      requestIp: request.requestIp,
      userAgent: request.userAgent,
      via: request.via,
    },
    { safeId: safe.id },
    safeIssuance(safe),
  );

  if (documents?.length && audit.uploaderMemberId) {
    await tx.document.createMany({
      data: documents.map((doc) => ({
        companyId,
        uploaderId: audit.uploaderMemberId,
        publicId: generatePublicId(),
        name: doc.name,
        bucketId: doc.bucketId,
        safeId: safe.id,
      })),
      skipDuplicates: true,
    });
  }

  await Audit.create(
    {
      action: audit.action,
      companyId,
      actor: { type: "user", id: actor.userId },
      context: { requestIp: request.requestIp, userAgent: request.userAgent },
      target: [{ type: "company", id: companyId }],
      summary: audit.summary,
    },
    tx,
  );
  return safe;
}

/** Authorizes securities:create and inserts a SAFE in one transaction. */
export function createSafe(
  deps: SafeDeps,
  input: SafeCreateInput,
  audit: { action: "safe.created" | "safe.imported"; summary: string },
): Promise<Safe> {
  return deps.db.$transaction(async (tx) => {
    const { memberId } = await assertAuthorized(
      deps.actor,
      "securities",
      "create",
      deps.companyId,
      { tx },
    );
    return insertSafe(tx, deps, input, {
      ...audit,
      uploaderMemberId: memberId,
    });
  });
}
