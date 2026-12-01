import { checkHealth, healthHttpStatus } from "@/lib/health";
import { db } from "@/server/db";

// Always evaluate at request time; never prerender or cache a health probe.
export const dynamic = "force-dynamic";
export const revalidate = 0;

export async function GET() {
  const report = await checkHealth({
    pingDatabase: () => db.$queryRaw`SELECT 1`,
    version: process.env.APP_VERSION,
  });

  return Response.json(report, {
    status: healthHttpStatus(report),
    headers: { "Cache-Control": "no-store, max-age=0" },
  });
}
