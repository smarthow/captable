import { db } from "@/server/db";
import { handleMcpRequest } from "@/server/mcp/http";
import { getOAuthConfig } from "@/server/oauth";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const handler = (req: Request) =>
  handleMcpRequest({ db, config: getOAuthConfig() }, req);

export {
  handler as POST,
  handler as GET,
  handler as DELETE,
  handler as OPTIONS,
};
