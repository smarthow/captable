import { z } from "zod";

/**
 * Certificate numbering is configured per share class: each class has a
 * free-form prefix (e.g. "CS", "PA", "ON") and its own sequence, producing
 * numbers such as `CS-1`, `CS-2`, `PA-1`.
 */

export const CERTIFICATE_PREFIX_REGEX = /^[A-Z][A-Z0-9]{0,7}$/;

export const CertificatePrefixSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(
    CERTIFICATE_PREFIX_REGEX,
    "Use 1-8 uppercase letters or digits, starting with a letter",
  );

const CERTIFICATE_NUMBER_REGEX = /^([A-Z][A-Z0-9]{0,7})-([1-9][0-9]*)$/;

export interface ShareClassNumbering {
  /** Free-form prefix configured on the share class, if any. */
  certificatePrefix?: string | null;
  /** Legacy enum prefix on ShareClass (CS | PS). */
  prefix?: string | null;
  classType?: "COMMON" | "PREFERRED" | string | null;
}

const DEFAULT_PREFIX_BY_CLASS_TYPE: Record<string, string> = {
  COMMON: "CS",
  PREFERRED: "PS",
};

/** Prefix used for a class: explicit config → legacy enum → class type default. */
export function resolveCertificatePrefix(shareClass: ShareClassNumbering) {
  const candidates = [
    shareClass.certificatePrefix,
    shareClass.prefix,
    shareClass.classType
      ? DEFAULT_PREFIX_BY_CLASS_TYPE[shareClass.classType]
      : undefined,
  ];

  for (const candidate of candidates) {
    const normalized = candidate?.trim().toUpperCase();
    if (normalized && CERTIFICATE_PREFIX_REGEX.test(normalized)) {
      return normalized;
    }
  }

  return "CS";
}

export function formatCertificateNumber(prefix: string, sequence: number) {
  if (!CERTIFICATE_PREFIX_REGEX.test(prefix)) {
    throw new Error(`Invalid certificate prefix: ${prefix}`);
  }
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new Error(`Invalid certificate sequence: ${sequence}`);
  }
  return `${prefix}-${sequence}`;
}

export function parseCertificateNumber(value: string) {
  const match = CERTIFICATE_NUMBER_REGEX.exec(value.trim());
  if (!match?.[1] || !match[2]) return null;
  const sequence = Number(match[2]);
  if (!Number.isSafeInteger(sequence)) return null;
  return { prefix: match[1], sequence };
}

/**
 * Next sequence for a prefix given the certificate numbers already used in
 * the company. Used as a fallback/consistency check; the service allocates
 * numbers atomically from the share class counter.
 */
export function nextCertificateSequence(
  prefix: string,
  existing: Iterable<string | null | undefined>,
) {
  let max = 0;
  for (const value of existing) {
    if (!value) continue;
    const parsed = parseCertificateNumber(value);
    if (parsed && parsed.prefix === prefix && parsed.sequence > max) {
      max = parsed.sequence;
    }
  }
  return max + 1;
}
