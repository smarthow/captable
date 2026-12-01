import { describe, expect, it, vi } from "vitest";
import {
  fetchClientMetadataDocument,
  isClientIdMetadataUrl,
  isPrivateAddress,
} from "../cimd";

const CLIENT_ID = "https://client.example/.well-known/mcp-client.json";
const publicResolver = async () => ["93.184.216.34"];

function jsonFetch(body: unknown, status = 200) {
  return vi.fn(
    async () => new Response(JSON.stringify(body), { status }),
  ) as unknown as typeof fetch;
}

describe("isClientIdMetadataUrl", () => {
  it("requires https with a path", () => {
    expect(isClientIdMetadataUrl(CLIENT_ID)).toBe(true);
    expect(isClientIdMetadataUrl("https://client.example")).toBe(false);
    expect(isClientIdMetadataUrl("http://client.example/x")).toBe(false);
    expect(isClientIdMetadataUrl("mcp_abc")).toBe(false);
  });
});

describe("isPrivateAddress", () => {
  it.each([
    "127.0.0.1",
    "10.1.2.3",
    "172.16.0.1",
    "192.168.1.1",
    "169.254.169.254",
    "100.64.0.1",
    "0.0.0.0",
    "::1",
    "fd00::1",
    "fe80::1",
    "::ffff:10.0.0.1",
  ])("%s is private", (a) => expect(isPrivateAddress(a)).toBe(true));
  it.each(["93.184.216.34", "2606:2800:220:1::1"])("%s is public", (a) =>
    expect(isPrivateAddress(a)).toBe(false),
  );
});

describe("fetchClientMetadataDocument", () => {
  const doc = {
    client_id: CLIENT_ID,
    client_name: "Example",
    redirect_uris: ["https://client.example/cb"],
    token_endpoint_auth_method: "none",
  };

  it("fetches and validates a document", async () => {
    const fetchImpl = jsonFetch(doc);
    const meta = await fetchClientMetadataDocument(CLIENT_ID, {
      fetchImpl,
      resolveHost: publicResolver,
    });
    expect(meta.client_name).toBe("Example");
    expect(fetchImpl).toHaveBeenCalledWith(
      CLIENT_ID,
      expect.objectContaining({ redirect: "error" }),
    );
  });

  it("blocks hosts resolving to private addresses (SSRF)", async () => {
    const fetchImpl = jsonFetch(doc);
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        fetchImpl,
        resolveHost: async () => ["169.254.169.254"],
      }),
    ).rejects.toThrow(/non-public/);
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it("blocks IP literals, localhost and explicit ports", async () => {
    const opts = { fetchImpl: jsonFetch(doc), resolveHost: publicResolver };
    await expect(
      fetchClientMetadataDocument("https://127.0.0.1/c.json", opts),
    ).rejects.toThrow(/public DNS/);
    await expect(
      fetchClientMetadataDocument("https://localhost/c.json", opts),
    ).rejects.toThrow(/public DNS/);
    await expect(
      fetchClientMetadataDocument("https://client.example:8443/c.json", opts),
    ).rejects.toThrow(/port/);
  });

  it("requires client_id to equal the document URL", async () => {
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        fetchImpl: jsonFetch({
          ...doc,
          client_id: "https://evil.example/c.json",
        }),
        resolveHost: publicResolver,
      }),
    ).rejects.toThrow(/must equal/);
  });

  it("rejects confidential auth methods and bad redirect URIs", async () => {
    const opts = { resolveHost: publicResolver };
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        ...opts,
        fetchImpl: jsonFetch({
          ...doc,
          token_endpoint_auth_method: "client_secret_basic",
        }),
      }),
    ).rejects.toThrow(/none/);
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        ...opts,
        fetchImpl: jsonFetch({
          ...doc,
          redirect_uris: ["http://evil.example/cb"],
        }),
      }),
    ).rejects.toThrow(/loopback/);
  });

  it("rejects oversized documents and HTTP errors", async () => {
    const opts = { resolveHost: publicResolver };
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        ...opts,
        fetchImpl: jsonFetch({ ...doc, pad: "x".repeat(20_000) }),
      }),
    ).rejects.toThrow(/exceeds/);
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        ...opts,
        fetchImpl: jsonFetch({}, 404),
      }),
    ).rejects.toThrow(/404/);
  });
});
