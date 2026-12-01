import type {
  AuthorizedSharesCheckInput,
  JurisdictionPack,
  ValidationIssue,
} from "../jurisdictions/types";

/**
 * Core authorized-shares check: for every class, issued + reserved + proposed
 * must not exceed authorized. The result is then passed to the pack hook,
 * which may adjust severity or add jurisdiction-specific issues.
 */
export function checkAuthorizedShares(
  input: AuthorizedSharesCheckInput,
  pack?: Pick<JurisdictionPack, "checkAuthorizedShares">,
): ValidationIssue[] {
  const issues: ValidationIssue[] = [];
  const classes = new Map(input.shareClasses.map((c) => [c.id, c]));
  const proposedByClass = new Map<string, bigint>();

  for (const p of input.proposed) {
    if (p.quantity < 0n) {
      issues.push({
        code: "core.negative_quantity",
        severity: "error",
        message: "Proposed quantity cannot be negative.",
        shareClassId: p.shareClassId,
      });
      continue;
    }
    if (!classes.has(p.shareClassId)) {
      issues.push({
        code: "core.unknown_share_class",
        severity: "error",
        message: `Unknown share class ${p.shareClassId}.`,
        shareClassId: p.shareClassId,
      });
      continue;
    }
    proposedByClass.set(
      p.shareClassId,
      (proposedByClass.get(p.shareClassId) ?? 0n) + p.quantity,
    );
  }

  for (const cls of input.shareClasses) {
    const proposed = proposedByClass.get(cls.id) ?? 0n;
    const used = cls.issued + cls.reserved + proposed;
    if (used > cls.authorizedShares) {
      issues.push({
        code: "core.authorized_exceeded",
        severity: "error",
        message: `${cls.name}: issued ${cls.issued} + reserved ${
          cls.reserved
        } + proposed ${proposed} = ${used} exceeds ${
          cls.authorizedShares
        } authorized by ${used - cls.authorizedShares}.`,
        params: {
          shareClassName: cls.name,
          issued: cls.issued.toString(),
          reserved: cls.reserved.toString(),
          proposed: proposed.toString(),
          authorized: cls.authorizedShares.toString(),
          excess: (used - cls.authorizedShares).toString(),
        },
        shareClassId: cls.id,
      });
    }
  }

  return pack?.checkAuthorizedShares
    ? pack.checkAuthorizedShares(input, issues)
    : issues;
}

/** Remaining authorized-but-unused shares per class (never negative). */
export function availableAuthorized(
  input: Pick<AuthorizedSharesCheckInput, "shareClasses">,
): Map<string, bigint> {
  const out = new Map<string, bigint>();
  for (const c of input.shareClasses) {
    const left = c.authorizedShares - c.issued - c.reserved;
    out.set(c.id, left > 0n ? left : 0n);
  }
  return out;
}
