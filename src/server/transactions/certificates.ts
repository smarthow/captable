import "server-only";

import {
  formatCertificateNumber,
  resolveCertificatePrefix,
} from "@/lib/transactions/certificates";
import type { TPrismaOrTransaction } from "@/server/db";

/** Upper bound on numbers skipped because legacy records already use them. */
const MAX_SKIPPED_NUMBERS = 1000;

/**
 * Allocates the next certificate number of a share class (e.g. `PA-3`).
 *
 * The increment is a single UPDATE on the share class row, so concurrent
 * transactions serialize on that row lock and never reuse a number. Numbers
 * already used by a ledger entry or a legacy Share (whose certificate ids
 * were typed by hand) are skipped. The unique (companyId, certificateNumber)
 * index on the ledger is the backstop. Must run inside the same DB
 * transaction that inserts the ledger entry.
 */
export async function allocateCertificateNumber(
  tx: TPrismaOrTransaction,
  companyId: string,
  shareClassId: string,
) {
  for (let attempt = 0; attempt <= MAX_SKIPPED_NUMBERS; attempt++) {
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

    const candidate = formatCertificateNumber(
      resolveCertificatePrefix(updated),
      updated.nextCertificateNumber - 1,
    );
    const [onLedger, onShares] = await Promise.all([
      tx.securityTransaction.count({
        where: { companyId, certificateNumber: candidate },
      }),
      tx.share.count({ where: { companyId, certificateId: candidate } }),
    ]);
    if (onLedger === 0 && onShares === 0) return candidate;
  }
  throw new Error(
    `Could not allocate a free certificate number for share class ${shareClassId}`,
  );
}
