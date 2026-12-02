import { OAUTH_SCOPE_NAMES } from "@/lib/oauth/scopes";
import {
  AUTHORIZE_PATH,
  type OAuthServerConfig,
  REGISTER_PATH,
  REVOKE_PATH,
  TOKEN_PATH,
} from "./config";

/** RFC 8414 authorization server metadata. */
export function authorizationServerMetadata(config: OAuthServerConfig) {
  const { issuer } = config;
  return {
    issuer,
    authorization_endpoint: `${issuer}${AUTHORIZE_PATH}`,
    token_endpoint: `${issuer}${TOKEN_PATH}`,
    registration_endpoint: `${issuer}${REGISTER_PATH}`,
    revocation_endpoint: `${issuer}${REVOKE_PATH}`,
    scopes_supported: [...OAUTH_SCOPE_NAMES],
    response_types_supported: ["code"],
    response_modes_supported: ["query"],
    grant_types_supported: ["authorization_code", "refresh_token"],
    token_endpoint_auth_methods_supported: [
      "none",
      "client_secret_post",
      "client_secret_basic",
    ],
    revocation_endpoint_auth_methods_supported: [
      "none",
      "client_secret_post",
      "client_secret_basic",
    ],
    code_challenge_methods_supported: ["S256"],
    authorization_response_iss_parameter_supported: true,
    client_id_metadata_document_supported: true,
    service_documentation: `${issuer}/docs/mcp`,
  };
}

/** RFC 9728 protected resource metadata for the MCP endpoint. */
export function protectedResourceMetadata(config: OAuthServerConfig) {
  return {
    resource: config.mcpResource,
    authorization_servers: [config.issuer],
    scopes_supported: [...OAUTH_SCOPE_NAMES],
    bearer_methods_supported: ["header"],
    resource_name: "Captable MCP server",
    resource_documentation: `${config.issuer}/docs/mcp`,
  };
}

/** URL of the protected resource metadata for the MCP resource (RFC 9728 §3.1). */
export function protectedResourceMetadataUrl(config: OAuthServerConfig) {
  const path = new URL(config.mcpResource).pathname;
  return `${config.issuer}/.well-known/oauth-protected-resource${path}`;
}
