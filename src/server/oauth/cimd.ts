import { lookup } from "node:dns/promises";
import { request } from "node:https";
import { type LookupFunction, isIP } from "node:net";
import {
  type ClientMetadata,
  ClientMetadataSchema,
  formatZodIssues,
} from "./client-metadata";
import { OAuthError } from "./errors";

/**
 * Client ID Metadata Documents (MCP authorization spec 2025-11-25,
 * draft-ietf-oauth-client-id-metadata-document): the client_id is an https
 * URL that serves the client's metadata as JSON.
 *
 * Fetching a URL chosen by an unauthenticated party is an SSRF vector, so:
 *  - https only, default port only, no credentials, must have a path;
 *  - the host must not be an IP literal, and every address it resolves to
 *    must be public; the check happens inside the connection's own DNS
 *    lookup, so the fetched address is the validated one (no DNS rebinding);
 *  - no redirects, 5 s timeout, 10 KB body limit enforced while streaming.
 */

const MAX_BYTES = 10 * 1024;
const TIMEOUT_MS = 5000;

export function isClientIdMetadataUrl(clientId: string): boolean {
  if (!clientId.startsWith("https://")) return false;
  try {
    const url = new URL(clientId);
    return url.pathname !== "/" && url.pathname !== "";
  } catch {
    return false;
  }
}

export function isPrivateAddress(address: string): boolean {
  const v = isIP(address);
  if (v === 4) {
    const [a = 0, b = 0, c = 0] = address.split(".").map(Number);
    return (
      a === 0 || // "this" network
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) || // CGNAT
      (a === 169 && b === 254) || // link-local, cloud metadata
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0 && (c === 0 || c === 2)) || // IETF, TEST-NET-1
      (a === 198 && (b === 18 || b === 19)) || // benchmarking
      (a === 198 && b === 51 && c === 100) || // TEST-NET-2
      (a === 203 && b === 0 && c === 113) || // TEST-NET-3
      a >= 224 // multicast, reserved, broadcast
    );
  }
  if (v === 6) {
    const lower = address.toLowerCase();
    if (lower.startsWith("::ffff:")) return isPrivateAddress(lower.slice(7));
    return (
      lower === "::" ||
      lower === "::1" ||
      /^f[cd]/.test(lower) || // unique local fc00::/7
      /^fe[89ab]/.test(lower) || // link-local fe80::/10
      lower.startsWith("ff") || // multicast
      lower.startsWith("64:ff9b:") || // NAT64
      lower.startsWith("2002:") || // 6to4
      lower.startsWith("2001:db8:") // documentation
    );
  }
  return true;
}

export type HostResolver = (hostname: string) => Promise<string[]>;

const defaultResolver: HostResolver = async (hostname) =>
  (await lookup(hostname, { all: true })).map((r) => r.address);

class UnsafeAddressError extends Error {}
class BodyTooLargeError extends Error {}

/**
 * DNS lookup used BY THE CONNECTION ITSELF: it resolves the name, rejects the
 * request if any address is private, and hands the socket only the validated
 * addresses. Because the check and the connection share one resolution, DNS
 * rebinding (public answer for a pre-check, private answer for the fetch)
 * is not possible.
 */
export function createPinnedLookup(resolveHost: HostResolver): LookupFunction {
  const pinned = (
    hostname: string,
    options: { all?: boolean },
    callback: (...args: unknown[]) => void,
  ) => {
    resolveHost(hostname).then(
      (addresses) => {
        if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
          callback(new UnsafeAddressError(hostname));
          return;
        }
        const list = addresses.map((address) => ({
          address,
          family: isIP(address),
        }));
        if (options?.all) callback(null, list);
        else callback(null, list[0]?.address, list[0]?.family);
      },
      (err: unknown) => callback(err),
    );
  };
  return pinned as unknown as LookupFunction;
}

export interface HttpGetOptions {
  lookup: LookupFunction;
  timeoutMs: number;
  maxBytes: number;
}

export type HttpGetter = (
  url: URL,
  options: HttpGetOptions,
) => Promise<{ status: number; body: string }>;

/**
 * GET over https with the pinned lookup, no redirects, a size cap, and two
 * time limits: `timeout` (socket idle) AND a total deadline, so a server that
 * trickles one byte at a time cannot hold the request open.
 */
export const httpsGet: HttpGetter = (url, { lookup, timeoutMs, maxBytes }) =>
  new Promise((resolve, reject) => {
    let settled = false;
    const finish = (fn: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(deadline);
      fn();
    };
    const req = request(
      url,
      {
        method: "GET",
        headers: { Accept: "application/json" },
        lookup,
        timeout: timeoutMs, // idle timeout
        agent: false, // fresh socket: every connection goes through `lookup`
      },
      (res) => {
        const chunks: Buffer[] = [];
        let total = 0;
        res.on("data", (chunk: Buffer) => {
          total += chunk.length;
          if (total > maxBytes) {
            req.destroy(new BodyTooLargeError());
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () =>
          finish(() =>
            resolve({
              status: res.statusCode ?? 0,
              body: Buffer.concat(chunks).toString("utf8"),
            }),
          ),
        );
        res.on("error", (err) => finish(() => reject(err)));
      },
    );
    // Total deadline for the whole exchange (connect + TLS + body).
    const deadline = setTimeout(
      () => req.destroy(new Error("deadline exceeded")),
      timeoutMs,
    );
    deadline.unref?.();
    req.on("timeout", () => req.destroy(new Error("idle timeout")));
    req.on("error", (err) => finish(() => reject(err)));
    req.end();
  });

export interface FetchClientMetadataOptions {
  httpGet?: HttpGetter;
  resolveHost?: HostResolver;
}

export async function fetchClientMetadataDocument(
  clientId: string,
  options: FetchClientMetadataOptions = {},
): Promise<ClientMetadata> {
  const httpGet = options.httpGet ?? httpsGet;
  const resolveHost = options.resolveHost ?? defaultResolver;
  const invalid = (msg: string) =>
    new OAuthError("invalid_client", `Client metadata document: ${msg}`);

  const url = new URL(clientId);
  if (url.username || url.password || url.port || url.hash) {
    throw invalid(
      "client_id URL must not contain credentials, port or fragment",
    );
  }
  const host = url.hostname.replace(/^\[|\]$/g, "");
  if (isIP(host) || host === "localhost" || host.endsWith(".localhost")) {
    throw invalid("client_id host must be a public DNS name");
  }

  let res: { status: number; body: string };
  try {
    res = await httpGet(url, {
      lookup: createPinnedLookup(resolveHost),
      timeoutMs: TIMEOUT_MS,
      maxBytes: MAX_BYTES,
    });
  } catch (e) {
    if (e instanceof UnsafeAddressError) {
      throw invalid("client_id host resolves to a non-public address");
    }
    if (e instanceof BodyTooLargeError) {
      throw invalid(`document exceeds ${MAX_BYTES} bytes`);
    }
    throw invalid("could not be fetched");
  }
  if (res.status >= 300 && res.status < 400) {
    throw invalid("redirects are not allowed");
  }
  if (res.status < 200 || res.status >= 300) {
    throw invalid(`fetch returned HTTP ${res.status}`);
  }

  let json: unknown;
  try {
    json = JSON.parse(res.body);
  } catch {
    throw invalid("document is not valid JSON");
  }
  if (
    typeof json !== "object" ||
    json === null ||
    (json as { client_id?: unknown }).client_id !== clientId
  ) {
    throw invalid("client_id in the document must equal the document URL");
  }
  const parsed = ClientMetadataSchema.safeParse(json);
  if (!parsed.success) throw invalid(formatZodIssues(parsed.error));
  const method = parsed.data.token_endpoint_auth_method ?? "none";
  if (method !== "none") {
    throw invalid("only token_endpoint_auth_method=none is supported");
  }
  return parsed.data;
}
