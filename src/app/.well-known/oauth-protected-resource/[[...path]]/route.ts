import { getOAuthDeps } from "@/server/oauth";
import { MCP_PATH } from "@/server/oauth/config";
import {
  handleProtectedResourceMetadata,
  preflight,
} from "@/server/oauth/handlers";

export const dynamic = "force-dynamic";

// RFC 9728 §3.1: /.well-known/oauth-protected-resource{resource path}.
// The bare URL is also served for clients that probe the origin root.
export function GET(
  _req: Request,
  { params }: { params: { path?: string[] } },
) {
  const suffix = params.path?.length ? `/${params.path.join("/")}` : "";
  if (suffix && suffix !== MCP_PATH)
    return new Response("Not found", { status: 404 });
  return handleProtectedResourceMetadata(getOAuthDeps());
}

export const OPTIONS = preflight;
