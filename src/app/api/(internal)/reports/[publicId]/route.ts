import { getReportRunnerDeps } from "@/server/reports/deps";
import {
  UNAUTHORIZED,
  errorResponse,
  sessionActor,
} from "@/server/reports/http";
import { listReports } from "@/server/reports/runner";

export const dynamic = "force-dynamic";

/** Lists the reports available to the signed-in member of `publicId`. */
export const GET = async (
  req: Request,
  { params }: { params: { publicId: string } },
) => {
  const actor = await sessionActor(req.headers);
  if (!actor) return UNAUTHORIZED();

  const result = await listReports(getReportRunnerDeps(), {
    publicId: params.publicId,
    actor,
  });
  if (!result.ok) return errorResponse(result);

  return Response.json(
    { reports: result.reports },
    { headers: { "Cache-Control": "no-store" } },
  );
};
