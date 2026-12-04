import type { PublicAPI } from "./hono";

/** Public base URL placeholder: the docs show it; servers set their own. */
export const OPENAPI_INFO = {
  openapi: "3.1.0",
  info: {
    version: "v1",
    title: "Captable REST API (v1)",
    description:
      "REST API for one company's cap table. Authenticate with a bearer access token created under Settings › Developer; every call is limited to what the token owner's role allows in the company.",
  },
} as const;

/** The OpenAPI 3.1 document of the public REST API (/api/v1/*). */
export function openApiDocument(api: PublicAPI) {
  return api.getOpenAPI31Document({
    ...OPENAPI_INFO,
    servers: [
      { url: "https://captable.example", description: "Your deployment" },
    ],
  });
}
