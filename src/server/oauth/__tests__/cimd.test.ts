import type { LookupFunction } from "node:net";
import { describe, expect, it, vi } from "vitest";
import {
  type HttpGetter,
  createPinnedLookup,
  fetchClientMetadataDocument,
  isClientIdMetadataUrl,
  isPrivateAddress,
} from "../cimd";

const CLIENT_ID = "https://client.example/.well-known/mcp-client.json";
const publicResolver = async () => ["93.184.216.34"];

/** Resolves a hostname through the pinned lookup, like a real socket would. */
function connectVia(lookup: LookupFunction, hostname: string) {
  return new Promise<string>((resolve, reject) => {
    (lookup as unknown as (...a: unknown[]) => void)(
      hostname,
      {},
      (err: unknown, address: string) => (err ? reject(err) : resolve(address)),
    );
  });
}

/** Fake HTTP client that "connects" through the provided lookup first. */
function getter(body: unknown, status = 200) {
  const connected: string[] = [];
  const fn = vi.fn<Parameters<HttpGetter>, ReturnType<HttpGetter>>(
    async (url, { lookup }) => {
      connected.push(await connectVia(lookup, url.hostname));
      const text = typeof body === "string" ? body : JSON.stringify(body);
      return { status, body: text };
    },
  );
  return { fn, connected };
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
    "198.18.0.1",
    "198.19.255.255",
    "192.0.2.10",
    "203.0.113.5",
    "::1",
    "fd00::1",
    "fe80::1",
    "febf::1",
    "::ffff:10.0.0.1",
    "64:ff9b::a9fe:a9fe",
    "2002:a9fe:a9fe::1",
    "2001:db8::1",
  ])("%s is private", (a) => expect(isPrivateAddress(a)).toBe(true));
  it.each(["93.184.216.34", "198.20.0.1", "2606:2800:220:1::1"])(
    "%s is public",
    (a) => expect(isPrivateAddress(a)).toBe(false),
  );
});

describe("createPinnedLookup", () => {
  it("returns the validated address to the socket", async () => {
    const lookup = createPinnedLookup(publicResolver);
    await expect(connectVia(lookup, "client.example")).resolves.toBe(
      "93.184.216.34",
    );
  });

  it("refuses if ANY resolved address is private", async () => {
    const lookup = createPinnedLookup(async () => [
      "93.184.216.34",
      "10.0.0.1",
    ]);
    await expect(connectVia(lookup, "client.example")).rejects.toThrow();
  });
});

describe("fetchClientMetadataDocument", () => {
  const doc = {
    client_id: CLIENT_ID,
    client_name: "Example",
    redirect_uris: ["https://client.example/cb"],
    token_endpoint_auth_method: "none",
  };

  it("fetches and validates a document over the pinned connection", async () => {
    const { fn, connected } = getter(doc);
    const meta = await fetchClientMetadataDocument(CLIENT_ID, {
      httpGet: fn,
      resolveHost: publicResolver,
    });
    expect(meta.client_name).toBe("Example");
    expect(connected).toEqual(["93.184.216.34"]);
  });

  it("blocks hosts resolving to private addresses (SSRF)", async () => {
    const { fn, connected } = getter(doc);
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        httpGet: fn,
        resolveHost: async () => ["169.254.169.254"],
      }),
    ).rejects.toThrow(/non-public/);
    expect(connected).toEqual([]);
  });

  it("is immune to DNS rebinding: the connection uses the checked answer", async () => {
    // A rebinding resolver answers public first, then private. With a
    // separate pre-check + fetch that second answer would be used for the
    // request. Here the connection's own lookup is the only resolution.
    const answers = [["93.184.216.34"], ["127.0.0.1"]];
    const rebinding = vi.fn(async () => answers.shift() ?? ["127.0.0.1"]);
    const { fn, connected } = getter(doc);
    await fetchClientMetadataDocument(CLIENT_ID, {
      httpGet: fn,
      resolveHost: rebinding,
    });
    expect(rebinding).toHaveBeenCalledTimes(1);
    expect(connected).toEqual(["93.184.216.34"]);

    // If the (only) resolution is the private one, nothing is fetched.
    const { fn: fn2, connected: c2 } = getter(doc);
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        httpGet: fn2,
        resolveHost: async () => ["127.0.0.1"],
      }),
    ).rejects.toThrow(/non-public/);
    expect(c2).toEqual([]);
  });

  it("blocks IP literals, localhost and explicit ports", async () => {
    const opts = { httpGet: getter(doc).fn, resolveHost: publicResolver };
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
        httpGet: getter({ ...doc, client_id: "https://evil.example/c.json" })
          .fn,
        resolveHost: publicResolver,
      }),
    ).rejects.toThrow(/must equal/);
  });

  it("rejects confidential auth methods and bad redirect URIs", async () => {
    const resolveHost = publicResolver;
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        resolveHost,
        httpGet: getter({
          ...doc,
          token_endpoint_auth_method: "client_secret_basic",
        }).fn,
      }),
    ).rejects.toThrow(/none/);
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        resolveHost,
        httpGet: getter({ ...doc, redirect_uris: ["http://evil.example/cb"] })
          .fn,
      }),
    ).rejects.toThrow(/loopback/);
  });

  it("rejects redirects, HTTP errors and invalid JSON", async () => {
    const resolveHost = publicResolver;
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        resolveHost,
        httpGet: getter(doc, 302).fn,
      }),
    ).rejects.toThrow(/redirects/);
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        resolveHost,
        httpGet: getter({}, 404).fn,
      }),
    ).rejects.toThrow(/404/);
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, {
        resolveHost,
        httpGet: getter("not json").fn,
      }),
    ).rejects.toThrow(/JSON/);
  });

  it("the real https client connects only through the pinned lookup", async () => {
    // No httpGet override: node:https must call our lookup, which refuses the
    // private answer before any socket is opened.
    const resolveHost = vi.fn(async () => ["127.0.0.1"]);
    await expect(
      fetchClientMetadataDocument(CLIENT_ID, { resolveHost }),
    ).rejects.toThrow(/non-public/);
    expect(resolveHost).toHaveBeenCalledWith("client.example");
  });

  it("passes the size cap and timeout to the HTTP client", async () => {
    const { fn } = getter(doc);
    await fetchClientMetadataDocument(CLIENT_ID, {
      httpGet: fn,
      resolveHost: publicResolver,
    });
    expect(fn.mock.calls[0]?.[1]).toMatchObject({
      maxBytes: 10 * 1024,
      timeoutMs: 5000,
    });
  });
});
