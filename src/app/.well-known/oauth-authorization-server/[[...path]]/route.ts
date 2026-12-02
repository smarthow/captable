import { getOAuthDeps } from "@/server/oauth";
import {
  handleAuthorizationServerMetadata,
  preflight,
} from "@/server/oauth/handlers";

export const dynamic = "force-dynamic";

// RFC 8414 §3. The issuer has no path component, so only the bare URL exists.
export function GET(
  _req: Request,
  { params }: { params: { path?: string[] } },
) {
  if (params.path?.length) return new Response("Not found", { status: 404 });
  return handleAuthorizationServerMetadata(getOAuthDeps());
}

export const OPTIONS = preflight;
