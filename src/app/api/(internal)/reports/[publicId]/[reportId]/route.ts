import { getReportRunnerDeps } from "@/server/reports/deps";
import {
  UNAUTHORIZED,
  contentDisposition,
  errorResponse,
  sessionActor,
} from "@/server/reports/http";
import { runReport } from "@/server/reports/runner";

export const dynamic = "force-dynamic";
// PDF rendering (@react-pdf) needs the Node.js runtime.
export const runtime = "nodejs";

/**
 * Generates and downloads a report for company `publicId`.
 * Query: `format` (pdf|csv|xlsx), `asOf` (YYYY-MM-DD) and report params.
 */
export const GET = async (
  req: Request,
  { params }: { params: { publicId: string; reportId: string } },
) => {
  const actor = await sessionActor(req.headers);
  if (!actor) return UNAUTHORIZED();

  const result = await runReport(getReportRunnerDeps(), {
    publicId: params.publicId,
    reportId: params.reportId,
    query: new URL(req.url).searchParams,
    actor,
  });
  if (!result.ok) return errorResponse(result);

  return new Response(result.body, {
    headers: {
      "Content-Type": result.contentType,
      "Content-Disposition": contentDisposition(result.filename),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
};
