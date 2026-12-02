import { generatePublicId } from "@/common/id";
import type { DecimalLike } from "@/lib/captable/decimal";
import { type Actor, assertAuthorized } from "@/lib/rbac/authorize";
import type { LedgerStatus } from "@/lib/transactions/issuance";
import type { SecuritiesStatusEnum, ShareLegendsEnum } from "@/prisma/enums";
import { Audit } from "@/server/audit";
import type { TPrisma } from "@/server/db";
import {
  shareIssuance,
  syncSecurityIssuance,
} from "@/server/transactions/issuance-sync";
import type { Share } from "@prisma/client";

/**
 * Share issuance shared by tRPC, the REST API and MCP. Inside one
 * transaction: authorize() on the securities subject, tenant checks, the
 * Share record, its documents, Audit, and the matching ISSUANCE ledger entry
 * via W7's issuance-sync (DRAFT/PENDING shares are ledger mirrors outside the
 * cap table; POSTED shares go through the ledger writer's checks).
 */

export interface ShareDeps {
  db: TPrisma;
  actor: Actor;
  companyId: string;
  request: {
    requestIp: string;
    userAgent: string;
    /** For audit summaries, e.g. "Ana Lima" or "Ana Lima via Claude". */
    actorName: string;
    /** Ledger audit channel, e.g. "web", "api", "mcp:<client>". */
    via?: string;
  };
}

export interface ShareCreateInput {
  stakeholderId: string;
  shareClassId: string;
  certificateId: string;
  status: SecuritiesStatusEnum;
  quantity: bigint | number;
  pricePerShare?: DecimalLike | null;
  capitalContribution?: DecimalLike | null;
  ipContribution?: DecimalLike | null;
  debtCancelled?: DecimalLike | null;
  otherContributions?: DecimalLike | null;
  /** ISO 4217; defaults to the share class currency. */
  currency?: string;
  cliffMonths?: number;
  vestingMonths?: number;
  companyLegends?: ShareLegendsEnum[];
  issueDate: Date;
  rule144Date?: Date | null;
  vestingStartDate?: Date | null;
  boardApprovalDate: Date;
  documents?: ReadonlyArray<{ bucketId: string; name: string }>;
}

export class ShareError extends Error {
  constructor(
    public readonly code: "NOT_FOUND",
    message: string,
  ) {
    super(message);
    this.name = "ShareError";
  }
}

const dec = (v: DecimalLike | null | undefined) =>
  v === null || v === undefined ? v : v.toString();

export function createShare(
  deps: ShareDeps,
  input: ShareCreateInput,
): Promise<{
  share: Share;
  ledger: { transactionId: string; status: LedgerStatus };
}> {
  const { db, actor, companyId, request } = deps;
  return db.$transaction(async (tx) => {
    const member = await assertAuthorized(
      actor,
      "securities",
      "create",
      companyId,
      {
        tx,
      },
    );

    // Tenant isolation: both references must belong to this company.
    const [stakeholder, shareClass] = await Promise.all([
      tx.stakeholder.findFirst({
        where: { id: input.stakeholderId, companyId },
        select: { id: true, name: true },
      }),
      tx.shareClass.findFirst({
        where: { id: input.shareClassId, companyId },
        select: { id: true, currency: true },
      }),
    ]);
    if (!stakeholder)
      throw new ShareError("NOT_FOUND", "Stakeholder not found");
    if (!shareClass) throw new ShareError("NOT_FOUND", "Share class not found");

    const share = await tx.share.create({
      data: {
        companyId,
        stakeholderId: stakeholder.id,
        shareClassId: shareClass.id,
        certificateId: input.certificateId,
        status: input.status,
        quantity: BigInt(input.quantity),
        pricePerShare: dec(input.pricePerShare),
        capitalContribution: dec(input.capitalContribution),
        ipContribution: dec(input.ipContribution),
        debtCancelled: dec(input.debtCancelled),
        otherContributions: dec(input.otherContributions),
        currency: input.currency ?? shareClass.currency,
        cliffMonths: input.cliffMonths ?? 0,
        vestingMonths: input.vestingMonths ?? 0,
        companyLegends: input.companyLegends ?? [],
        issueDate: input.issueDate,
        rule144Date: input.rule144Date ?? null,
        vestingStartDate: input.vestingStartDate ?? null,
        boardApprovalDate: input.boardApprovalDate,
      },
    });

    if (input.documents?.length) {
      await tx.document.createMany({
        data: input.documents.map((doc) => ({
          companyId,
          uploaderId: member.memberId,
          publicId: generatePublicId(),
          name: doc.name,
          bucketId: doc.bucketId,
          shareId: share.id,
        })),
        skipDuplicates: true,
      });
    }

    await Audit.create(
      {
        action: "share.created",
        companyId,
        actor: { type: "user", id: actor.userId },
        context: { requestIp: request.requestIp, userAgent: request.userAgent },
        target: [{ type: "share", id: share.id }],
        summary: `${request.actorName} added share ${share.certificateId} for stakeholder ${stakeholder.name}`,
      },
      tx,
    );

    const ledger = await syncSecurityIssuance(
      tx,
      {
        companyId,
        actorUserId: actor.userId,
        requestIp: request.requestIp,
        userAgent: request.userAgent,
        via: request.via,
      },
      { shareId: share.id },
      shareIssuance(share),
    );

    return { share, ledger };
  });
}
