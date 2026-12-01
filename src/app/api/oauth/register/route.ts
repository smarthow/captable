import { getOAuthDeps } from "@/server/oauth";
import { handleRegister, preflight } from "@/server/oauth/handlers";

export const dynamic = "force-dynamic";

export function POST(req: Request) {
  return handleRegister(getOAuthDeps(), req);
}

export const OPTIONS = preflight;
