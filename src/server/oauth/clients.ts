import type { TPrismaOrTransaction } from "@/server/db";
import type { OAuthClient, Prisma } from "@prisma/client";
import {
  type FetchClientMetadataOptions,
  fetchClientMetadataDocument,
  isClientIdMetadataUrl,
} from "./cimd";
import {
  type ClientMetadata,
  ClientMetadataSchema,
  formatZodIssues,
} from "./client-metadata";
import type { OAuthServerConfig } from "./config";
import { generateSecret, hashSecret, safeEqual } from "./crypto";
import { OAuthError } from "./errors";

/** How long a cached metadata document may be served when refetching fails. */
const MAX_STALE_METADATA_MS = 7 * 24 * 60 * 60 * 1000;

/** RFC 7591 dynamic client registration. */
export async function registerClient(
  db: TPrismaOrTransaction,
  body: unknown,
): Promise<Record<string, unknown>> {
  const parsed = ClientMetadataSchema.safeParse(body);
  if (!parsed.success) {
    const redirectIssue = parsed.error.issues.some(
      (i) => i.path[0] === "redirect_uris",
    );
    throw new OAuthError(
      redirectIssue ? "invalid_redirect_uri" : "invalid_client_metadata",
      formatZodIssues(parsed.error),
    );
  }
  const meta = parsed.data;
  // RFC 7591 §2: the default is client_secret_basic.
  const authMethod = meta.token_endpoint_auth_method ?? "client_secret_basic";
  const grantTypes = meta.grant_types ?? ["authorization_code"];
  if (!grantTypes.includes("authorization_code")) {
    throw new OAuthError(
      "invalid_client_metadata",
      "grant_types must include authorization_code",
    );
  }

  const clientId = generateSecret("dc").replace("cto_dc_", "mcp_");
  const clientSecret = authMethod === "none" ? undefined : generateSecret("cs");

  const client = await db.oAuthClient.create({
    data: {
      clientId,
      registrationType: "DYNAMIC",
      clientName: meta.client_name ?? "Unnamed MCP client",
      clientUri: meta.client_uri,
      logoUri: meta.logo_uri,
      redirectUris: meta.redirect_uris,
      grantTypes,
      tokenEndpointAuthMethod: authMethod,
      clientSecretHash: clientSecret ? hashSecret(clientSecret) : null,
      softwareId: meta.software_id,
      softwareVersion: meta.software_version,
      metadata: meta as Prisma.InputJsonValue,
    },
  });

  return {
    client_id: client.clientId,
    client_id_issued_at: Math.floor(client.createdAt.getTime() / 1000),
    ...(clientSecret
      ? { client_secret: clientSecret, client_secret_expires_at: 0 }
      : {}),
    client_name: client.clientName,
    redirect_uris: client.redirectUris,
    grant_types: client.grantTypes,
    response_types: ["code"],
    token_endpoint_auth_method: authMethod,
    ...(meta.client_uri ? { client_uri: meta.client_uri } : {}),
    ...(meta.logo_uri ? { logo_uri: meta.logo_uri } : {}),
    ...(meta.software_id ? { software_id: meta.software_id } : {}),
    ...(meta.software_version
      ? { software_version: meta.software_version }
      : {}),
  };
}

/**
 * Resolves a client_id to a registered client. URL-shaped client_ids are
 * treated as Client ID Metadata Documents and fetched (and cached) on demand.
 */
export async function resolveClient(
  db: TPrismaOrTransaction,
  config: OAuthServerConfig,
  clientId: string,
  options: FetchClientMetadataOptions = {},
): Promise<OAuthClient | null> {
  if (!clientId || clientId.length > 2048) return null;
  const existing = await db.oAuthClient.findUnique({ where: { clientId } });

  if (!isClientIdMetadataUrl(clientId)) return existing;

  const fresh =
    existing?.metadataFetchedAt &&
    Date.now() - existing.metadataFetchedAt.getTime() <
      config.clientMetadataCacheSeconds * 1000;
  if (existing && fresh) return existing;

  let meta: ClientMetadata;
  try {
    meta = await fetchClientMetadataDocument(clientId, options);
  } catch (e) {
    // The publisher's host is down or misbehaving: keep serving the last good
    // copy for a bounded time instead of breaking every token refresh.
    if (
      existing?.metadataFetchedAt &&
      Date.now() - existing.metadataFetchedAt.getTime() < MAX_STALE_METADATA_MS
    ) {
      return existing;
    }
    throw e;
  }
  const data = {
    registrationType: "METADATA_DOCUMENT" as const,
    clientName: meta.client_name ?? new URL(clientId).hostname,
    clientUri: meta.client_uri ?? null,
    logoUri: meta.logo_uri ?? null,
    redirectUris: meta.redirect_uris,
    grantTypes: meta.grant_types ?? ["authorization_code", "refresh_token"],
    tokenEndpointAuthMethod: "none",
    clientSecretHash: null,
    softwareId: meta.software_id ?? null,
    softwareVersion: meta.software_version ?? null,
    metadata: meta as Prisma.InputJsonValue,
    metadataFetchedAt: new Date(),
  };
  return db.oAuthClient.upsert({
    where: { clientId },
    create: { clientId, ...data },
    update: data,
  });
}

export interface ClientCredentials {
  clientId?: string;
  clientSecret?: string;
  /** Which method the request used to present credentials. */
  method: "none" | "client_secret_post" | "client_secret_basic";
}

/** Extracts client credentials from a token/revocation request. */
export function readClientCredentials(
  headers: Headers,
  form: URLSearchParams,
): ClientCredentials {
  const auth = headers.get("authorization");
  if (auth?.toLowerCase().startsWith("basic ")) {
    let decoded: string;
    try {
      decoded = Buffer.from(auth.slice(6).trim(), "base64").toString("utf8");
    } catch {
      throw new OAuthError("invalid_client", "Malformed Basic credentials");
    }
    const idx = decoded.indexOf(":");
    if (idx < 0) {
      throw new OAuthError("invalid_client", "Malformed Basic credentials");
    }
    try {
      return {
        clientId: decodeURIComponent(decoded.slice(0, idx)),
        clientSecret: decodeURIComponent(decoded.slice(idx + 1)),
        method: "client_secret_basic",
      };
    } catch {
      // Malformed percent-encoding (URIError) is a client error, not a 500.
      throw new OAuthError("invalid_client", "Malformed Basic credentials");
    }
  }
  const clientId = form.get("client_id") ?? undefined;
  const clientSecret = form.get("client_secret") ?? undefined;
  return {
    clientId,
    clientSecret,
    method: clientSecret ? "client_secret_post" : "none",
  };
}

/** Authenticates the client at the token / revocation endpoint. */
export async function authenticateClient(
  db: TPrismaOrTransaction,
  config: OAuthServerConfig,
  creds: ClientCredentials,
  options: FetchClientMetadataOptions = {},
): Promise<OAuthClient> {
  const fail = () =>
    new OAuthError("invalid_client", "Client authentication failed", {
      headers:
        creds.method === "client_secret_basic"
          ? { "WWW-Authenticate": 'Basic realm="oauth"' }
          : {},
    });
  if (!creds.clientId) throw fail();
  const client = await resolveClient(db, config, creds.clientId, options);
  if (!client) throw fail();

  if (client.tokenEndpointAuthMethod === "none") {
    if (creds.clientSecret) throw fail();
    return client;
  }
  if (
    !creds.clientSecret ||
    !client.clientSecretHash ||
    !safeEqual(hashSecret(creds.clientSecret), client.clientSecretHash)
  ) {
    throw fail();
  }
  return client;
}
