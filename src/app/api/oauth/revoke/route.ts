import { handleRevoke, preflight } from "@/server/oauth/handlers";
import { oauthDeps } from "@/server/oauth";

export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return handleRevoke(oauthDeps, req);
}

export const OPTIONS = preflight;
