import EmptyState from "@/components/common/empty-state";
import ReportCard from "@/components/reports/report-card";
import { UnAuthorizedState } from "@/components/ui/un-authorized-state";
import { getReportRunnerDeps } from "@/server/reports/deps";
import { sessionActor } from "@/server/reports/http";
import { listReports } from "@/server/reports/runner";
import { RiFilePdf2Fill } from "@remixicon/react";
import type { Metadata } from "next";
import { headers } from "next/headers";
import { notFound } from "next/navigation";

export const metadata: Metadata = {
  title: "Reports",
};

const ReportsPage = async ({
  params: { publicId },
}: {
  params: { publicId: string };
}) => {
  const actor = await sessionActor(headers());
  if (!actor) return <UnAuthorizedState />;

  // Same membership + RBAC gate as the download API.
  const result = await listReports(getReportRunnerDeps(), { publicId, actor });
  if (!result.ok) {
    if (result.status === 404) notFound();
    return <UnAuthorizedState />;
  }

  if (result.reports.length === 0) {
    return (
      <EmptyState
        icon={<RiFilePdf2Fill />}
        title="No reports available."
        subtitle="Reports will appear here once they are enabled for your company."
      />
    );
  }

  const core = result.reports.filter((r) => r.source === "core");
  const pack = result.reports.filter((r) => r.source !== "core");

  return (
    <div className="flex flex-col gap-y-3">
      <div className="gap-y-3">
        <h3 className="font-medium">Reports</h3>
        <p className="text-sm text-muted-foreground">
          Generate reports from your company{`'`}s cap table and ledger as PDF,
          CSV or Excel.
        </p>
      </div>

      <section className="mt-3 grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
        {core.map((report) => (
          <ReportCard key={report.id} publicId={publicId} report={report} />
        ))}
      </section>

      {pack.length ? (
        <>
          <div className="mt-6">
            <h4 className="font-medium">Jurisdiction reports</h4>
            <p className="text-sm text-muted-foreground">
              Reports provided by your company{`'`}s jurisdiction (
              {pack[0]?.source}).
            </p>
          </div>
          <section className="grid gap-6 sm:grid-cols-2 lg:grid-cols-3">
            {pack.map((report) => (
              <ReportCard key={report.id} publicId={publicId} report={report} />
            ))}
          </section>
        </>
      ) : null}
    </div>
  );
};

export default ReportsPage;
