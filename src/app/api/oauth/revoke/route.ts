import { getOAuthDeps } from "@/server/oauth";
import { handleRevoke, preflight } from "@/server/oauth/handlers";

export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return handleRevoke(getOAuthDeps(), req);
}

export const OPTIONS = preflight;
