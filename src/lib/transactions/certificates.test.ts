import { describe, expect, it } from "vitest";
import {
  CertificatePrefixSchema,
  formatCertificateNumber,
  nextCertificateSequence,
  parseCertificateNumber,
  resolveCertificatePrefix,
} from "./certificates";

describe("certificate numbering", () => {
  it("prefers the configured prefix per share class", () => {
    expect(
      resolveCertificatePrefix({ certificatePrefix: "pa", prefix: "PS" }),
    ).toBe("PA");
  });

  it("falls back to the legacy enum prefix, then the class type", () => {
    expect(resolveCertificatePrefix({ prefix: "PS" })).toBe("PS");
    expect(resolveCertificatePrefix({ classType: "PREFERRED" })).toBe("PS");
    expect(resolveCertificatePrefix({ classType: "COMMON" })).toBe("CS");
    expect(resolveCertificatePrefix({ certificatePrefix: "  " })).toBe("CS");
  });

  it("ignores invalid configured prefixes", () => {
    expect(
      resolveCertificatePrefix({ certificatePrefix: "1X", prefix: "CS" }),
    ).toBe("CS");
  });

  it("formats and parses round-trip", () => {
    const value = formatCertificateNumber("PA", 12);
    expect(value).toBe("PA-12");
    expect(parseCertificateNumber(value)).toEqual({
      prefix: "PA",
      sequence: 12,
    });
  });

  it("rejects invalid inputs", () => {
    expect(() => formatCertificateNumber("pa", 1)).toThrow();
    expect(() => formatCertificateNumber("PA", 0)).toThrow();
    expect(() => formatCertificateNumber("PA", 1.5)).toThrow();
    expect(parseCertificateNumber("PA-0")).toBeNull();
    expect(parseCertificateNumber("PA-01")).toBeNull();
    expect(parseCertificateNumber("legacy-cert")).toBeNull();
  });

  it("computes the next sequence per prefix only", () => {
    expect(
      nextCertificateSequence("CS", ["CS-1", "CS-7", "PA-20", null, "x"]),
    ).toBe(8);
    expect(nextCertificateSequence("PA", [])).toBe(1);
  });

  it("validates prefix configuration input", () => {
    expect(CertificatePrefixSchema.parse(" on ")).toBe("ON");
    expect(CertificatePrefixSchema.safeParse("TOO-LONG").success).toBe(false);
  });
});
