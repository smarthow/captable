import { describe, expect, it } from "vitest";
import { redirectUriMatches, validateRedirectUri } from "../redirect-uri";

describe("validateRedirectUri", () => {
  it.each([
    "https://claude.ai/api/mcp/auth_callback",
    "http://localhost:6274/oauth/callback",
    "http://127.0.0.1:33418/callback",
    "http://[::1]:8080/cb",
    "cursor://anysphere.cursor-retrieval/oauth/callback",
  ])("accepts %s", (uri) => expect(validateRedirectUri(uri)).toBeNull());

  it.each([
    ["http://example.com/cb", "loopback"],
    ["https://example.com/cb#frag", "fragment"],
    ["javascript:alert(1)", "not allowed"],
    ["data:text/html,hi", "not allowed"],
    ["file:///etc/passwd", "not allowed"],
    ["https://user:pw@example.com/cb", "credentials"],
    ["/relative", "absolute"],
  ])("rejects %s", (uri, msg) =>
    expect(validateRedirectUri(uri)).toContain(msg),
  );
});

describe("redirectUriMatches", () => {
  it("requires exact match for non-loopback URIs", () => {
    expect(
      redirectUriMatches(["https://a.example/cb"], "https://a.example/cb"),
    ).toBe(true);
    expect(
      redirectUriMatches(["https://a.example/cb"], "https://a.example/cb/"),
    ).toBe(false);
    expect(
      redirectUriMatches(["https://a.example/cb"], "https://a.example/cb?x=1"),
    ).toBe(false);
    expect(
      redirectUriMatches(
        ["https://a.example:443/cb"],
        "https://a.example:8443/cb",
      ),
    ).toBe(false);
  });

  it("ignores the port for loopback redirect URIs (RFC 8252 §7.3)", () => {
    expect(
      redirectUriMatches(["http://127.0.0.1/cb"], "http://127.0.0.1:51234/cb"),
    ).toBe(true);
    expect(
      redirectUriMatches(["http://127.0.0.1:1/cb"], "http://127.0.0.1:2/other"),
    ).toBe(false);
    expect(
      redirectUriMatches(["http://127.0.0.1/cb"], "http://localhost:2/cb"),
    ).toBe(false);
  });
});
