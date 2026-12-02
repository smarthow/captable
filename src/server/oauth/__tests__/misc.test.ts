import {
  OAUTH_SCOPE_NAMES,
  normalizeScopes,
  parseScopeParam,
} from "@/lib/oauth/scopes";
import { describe, expect, it } from "vitest";
import { readClientCredentials } from "../clients";
import { canonicalResource, createOAuthConfig } from "../config";
import { OAuthError } from "../errors";
import {
  authorizationServerMetadata,
  protectedResourceMetadata,
  protectedResourceMetadataUrl,
} from "../metadata";
import { RateLimiter, clientIp } from "../rate-limit";

const config = createOAuthConfig("https://captable.example/");

describe("metadata", () => {
  it("advertises an OAuth 2.1 + MCP compliant AS (RFC 8414)", () => {
    const m = authorizationServerMetadata(config);
    expect(m.issuer).toBe("https://captable.example");
    expect(m.code_challenge_methods_supported).toEqual(["S256"]);
    expect(m.grant_types_supported).not.toContain("implicit");
    expect(m.grant_types_supported).not.toContain("password");
    expect(m.client_id_metadata_document_supported).toBe(true);
    expect(m.registration_endpoint).toBe(
      "https://captable.example/api/oauth/register",
    );
    expect(m.scopes_supported).toEqual([...OAUTH_SCOPE_NAMES]);
  });

  it("describes the MCP endpoint as protected resource (RFC 9728)", () => {
    const m = protectedResourceMetadata(config);
    expect(m.resource).toBe("https://captable.example/api/mcp");
    expect(m.authorization_servers).toEqual(["https://captable.example"]);
    expect(protectedResourceMetadataUrl(config)).toBe(
      "https://captable.example/.well-known/oauth-protected-resource/api/mcp",
    );
  });
});

describe("canonicalResource", () => {
  it("normalizes case and trailing slash, rejects fragments and non-http", () => {
    expect(canonicalResource("HTTPS://Captable.Example/api/mcp/")).toBe(
      "https://captable.example/api/mcp",
    );
    expect(canonicalResource("https://captable.example/api/mcp#x")).toBeNull();
    expect(canonicalResource("urn:foo")).toBeNull();
  });
});

describe("scopes", () => {
  it("parses, dedupes and drops unknown scopes", () => {
    expect(parseScopeParam("a  b a")).toEqual(["a", "b"]);
    expect(
      normalizeScopes(["stakeholders:read", "nope", "captable:read"]),
    ).toEqual(["captable:read", "stakeholders:read"]);
  });
});

describe("RateLimiter", () => {
  it("limits per key within a window", () => {
    let t = 0;
    const rl = new RateLimiter(2, 1000, () => t);
    expect(rl.hit("a").ok).toBe(true);
    expect(rl.hit("a").ok).toBe(true);
    const third = rl.hit("a");
    expect(third.ok).toBe(false);
    expect(rl.hit("b").ok).toBe(true);
    t = 1000;
    expect(rl.hit("a").ok).toBe(true);
  });
});

describe("clientIp", () => {
  it("uses the LAST X-Forwarded-For hop and ignores client-settable headers", () => {
    expect(
      clientIp(new Headers({ "x-forwarded-for": "6.6.6.6, 5.5.5.5, 1.2.3.4" })),
    ).toBe("1.2.3.4");
    // X-Real-IP is client-settable unless the proxy overwrites it: ignored.
    expect(
      clientIp(
        new Headers({
          "x-real-ip": "6.6.6.6",
          "x-forwarded-for": "1.2.3.4",
        }),
      ),
    ).toBe("1.2.3.4");
    expect(clientIp(new Headers({ "x-real-ip": "6.6.6.6" }))).toBe("unknown");
    expect(clientIp(new Headers())).toBe("unknown");
  });
});

describe("readClientCredentials", () => {
  it("maps malformed Basic percent-encoding to invalid_client, not a 500", () => {
    const headers = new Headers({
      authorization: `Basic ${Buffer.from("client:%E0%A4%A").toString(
        "base64",
      )}`,
    });
    let caught: unknown;
    try {
      readClientCredentials(headers, new URLSearchParams());
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(OAuthError);
    expect((caught as OAuthError).code).toBe("invalid_client");
  });
});
