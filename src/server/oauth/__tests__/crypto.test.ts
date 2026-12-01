import { describe, expect, it } from "vitest";
import {
  generateSecret,
  hashSecret,
  isValidCodeVerifier,
  isValidS256Challenge,
  s256,
  verifyPkceS256,
} from "../crypto";

describe("PKCE S256", () => {
  // RFC 7636 Appendix B test vector.
  const verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk";
  const challenge = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM";

  it("matches the RFC 7636 test vector", () => {
    expect(s256(verifier)).toBe(challenge);
    expect(verifyPkceS256(verifier, challenge)).toBe(true);
  });

  it("rejects a wrong verifier", () => {
    expect(verifyPkceS256(`${verifier.slice(0, -1)}A`, challenge)).toBe(false);
  });

  it("rejects verifiers outside 43..128 unreserved chars", () => {
    expect(isValidCodeVerifier("short")).toBe(false);
    expect(isValidCodeVerifier("a".repeat(129))).toBe(false);
    expect(isValidCodeVerifier(`${"a".repeat(42)}!`)).toBe(false);
    expect(isValidCodeVerifier("a".repeat(43))).toBe(true);
    // plain method: verifier equal to challenge must not pass as S256
    expect(verifyPkceS256(challenge, challenge)).toBe(false);
  });

  it("validates challenge shape", () => {
    expect(isValidS256Challenge(challenge)).toBe(true);
    expect(isValidS256Challenge(`${challenge}=`)).toBe(false);
  });
});

describe("secrets", () => {
  it("are prefixed, unique and hash deterministically", () => {
    const a = generateSecret("at");
    const b = generateSecret("at");
    expect(a).toMatch(/^cto_at_[A-Za-z0-9_-]{43}$/);
    expect(a).not.toBe(b);
    expect(hashSecret(a)).toBe(hashSecret(a));
    expect(hashSecret(a)).not.toBe(hashSecret(b));
  });
});
