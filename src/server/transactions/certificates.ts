import "server-only";

import {
  formatCertificateNumber,
  resolveCertificatePrefix,
} from "@/lib/transactions/certificates";
import type { TPrismaOrTransaction } from "@/server/db";

/**
 * Allocates the next certificate number of a share class (e.g. `PA-3`).
 *
 * The increment is a single UPDATE on the share class row, so concurrent
 * transactions serialize on that row lock and never reuse a number; the
 * unique (companyId, certificateNumber) index on the ledger is the backstop.
 * Must run inside the same DB transaction that inserts the ledger entry.
 */
export async function allocateCertificateNumber(
  tx: TPrismaOrTransaction,
  companyId: string,
  shareClassId: string,
) {
  const updated = await tx.shareClass.update({
    where: { id: shareClassId, companyId },
    data: { nextCertificateNumber: { increment: 1 } },
    select: {
      nextCertificateNumber: true,
      certificatePrefix: true,
      prefix: true,
      classType: true,
    },
  });

  const sequence = updated.nextCertificateNumber - 1;
  return formatCertificateNumber(resolveCertificatePrefix(updated), sequence);
}
