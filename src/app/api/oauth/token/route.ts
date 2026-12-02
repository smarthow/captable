import { getOAuthDeps } from "@/server/oauth";
import { handleToken, preflight } from "@/server/oauth/handlers";

export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return handleToken(getOAuthDeps(), req);
}

export const OPTIONS = preflight;
