import { lookup } from "node:dns/promises";
import { isIP } from "node:net";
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
 *  - the host must not be an IP literal or resolve to a private/loopback/
 *    link-local address;
 *  - no redirects, 5 s timeout, 10 KB body limit.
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
    const [a = 0, b = 0] = address.split(".").map(Number);
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      a >= 224
    );
  }
  if (v === 6) {
    const lower = address.toLowerCase();
    if (lower.startsWith("::ffff:")) return isPrivateAddress(lower.slice(7));
    return (
      lower === "::" ||
      lower === "::1" ||
      lower.startsWith("fc") ||
      lower.startsWith("fd") ||
      lower.startsWith("fe80") ||
      lower.startsWith("ff")
    );
  }
  return true;
}

export type HostResolver = (hostname: string) => Promise<string[]>;

const defaultResolver: HostResolver = async (hostname) =>
  (await lookup(hostname, { all: true })).map((r) => r.address);

export interface FetchClientMetadataOptions {
  fetchImpl?: typeof fetch;
  resolveHost?: HostResolver;
}

export async function fetchClientMetadataDocument(
  clientId: string,
  options: FetchClientMetadataOptions = {},
): Promise<ClientMetadata> {
  const fetchImpl = options.fetchImpl ?? fetch;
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
  let addresses: string[];
  try {
    addresses = await resolveHost(host);
  } catch {
    throw invalid("client_id host could not be resolved");
  }
  if (addresses.length === 0 || addresses.some(isPrivateAddress)) {
    throw invalid("client_id host resolves to a non-public address");
  }

  // AbortController + an unref'd, always-cleared timer rather than
  // AbortSignal.timeout(): on Node 20 the latter keeps the event loop (and
  // test workers) alive until it fires.
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  timer.unref?.();
  let res: Response;
  try {
    res = await fetchImpl(clientId, {
      redirect: "error",
      headers: { Accept: "application/json" },
      signal: controller.signal,
    });
  } catch {
    clearTimeout(timer);
    throw invalid("could not be fetched");
  }
  if (!res.ok) {
    clearTimeout(timer);
    throw invalid(`fetch returned HTTP ${res.status}`);
  }

  const text = await readLimited(res, MAX_BYTES)
    .catch(() => {
      throw invalid(`document exceeds ${MAX_BYTES} bytes`);
    })
    .finally(() => clearTimeout(timer));
  let json: unknown;
  try {
    json = JSON.parse(text);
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

async function readLimited(res: Response, max: number): Promise<string> {
  if (!res.body) return "";
  const reader = res.body.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    total += value.byteLength;
    if (total > max) {
      await reader.cancel();
      throw new Error("too large");
    }
    chunks.push(value);
  }
  return Buffer.concat(chunks).toString("utf8");
}
