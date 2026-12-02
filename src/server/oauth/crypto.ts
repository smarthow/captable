import { createHash, randomBytes, timingSafeEqual } from "node:crypto";

export type TokenKind = "ac" | "at" | "rt" | "cs" | "dc";

/**
 * Generates a high-entropy opaque secret with a recognizable prefix so leaked
 * tokens can be found by secret scanners: `cto_<kind>_<base64url(32 bytes)>`.
 */
export function generateSecret(kind: TokenKind): string {
  return `cto_${kind}_${randomBytes(32).toString("base64url")}`;
}

/**
 * Hash used to store and look up secrets. Secrets are 256-bit random values,
 * so a fast unsalted hash is appropriate (no dictionary to attack) and allows
 * an indexed lookup.
 */
export function hashSecret(secret: string): string {
  return createHash("sha256").update(secret).digest("hex");
}

export function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && timingSafeEqual(ab, bb);
}

/** RFC 7636 §4.1: 43–128 characters from the unreserved set. */
const CODE_VERIFIER_RE = /^[A-Za-z0-9\-._~]{43,128}$/;
/** S256 challenge is base64url(sha256(verifier)) without padding: 43 chars. */
const CODE_CHALLENGE_RE = /^[A-Za-z0-9\-_]{43}$/;

export function isValidCodeVerifier(verifier: string): boolean {
  return CODE_VERIFIER_RE.test(verifier);
}

export function isValidS256Challenge(challenge: string): boolean {
  return CODE_CHALLENGE_RE.test(challenge);
}

export function s256(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

/** Verifies a PKCE S256 code_verifier against the stored code_challenge. */
export function verifyPkceS256(verifier: string, challenge: string): boolean {
  if (!isValidCodeVerifier(verifier)) return false;
  return safeEqual(s256(verifier), challenge);
}
