import ActivitiesCard from "@/components/dashboard/overview/activities-card";
import DonutCard from "@/components/dashboard/overview/donut-card";
import EmptyOverview from "@/components/dashboard/overview/empty";
import GroupStructureCard from "@/components/dashboard/overview/group-structure-card";
import SummaryTable from "@/components/dashboard/overview/summary-table";
import OverviewCard from "@/components/dashboard/overview/top-card";
import { UnAuthorizedState } from "@/components/ui/un-authorized-state";
import { formatMoney, formatShares, toDonutData } from "@/lib/overview/format";
import { authorize } from "@/lib/rbac/authorize";
import { withServerComponentSession } from "@/server/auth";
import { db } from "@/server/db";
import {
  loadGroupStructure,
  loadOverview,
} from "@/server/overview/load-overview";
import type { Metadata } from "next";

export const metadata: Metadata = {
  title: "Overview",
};

const todayUtc = () => new Date().toISOString().slice(0, 10);

const OverviewPage = async ({
  params: { publicId },
}: {
  params: { publicId: string };
}) => {
  const { user } = await withServerComponentSession();
  const firstName = user.name?.split(" ")[0];

  // The overview is a projection of the cap table: same permission.
  const access = await authorize(
    { type: "user", userId: user.id },
    "captable",
    "read",
    user.companyId,
  );
  if (!access.allowed) {
    return <UnAuthorizedState />;
  }

  const [overview, group] = await Promise.all([
    loadOverview({ db, companyId: user.companyId, asOf: todayUtc() }),
    loadGroupStructure({ db, companyId: user.companyId, userId: user.id }),
  ]);

  const { locale } = overview;

  // Holding companies may have no equity of their own yet: still show the group.
  if (overview.isEmpty) {
    return (
      <>
        <EmptyOverview firstName={firstName} publicCompanyId={publicId} />
        {group && (
          <section className="mx-auto mt-6 max-w-2xl">
            <GroupStructureCard group={group} locale={locale} />
          </section>
        )}
      </>
    );
  }

  const { raisedBreakdown } = overview;
  const raisedDetail = [
    `Equity ${formatMoney(
      raisedBreakdown.equity.amount,
      raisedBreakdown.equity.currency,
      locale,
    )}`,
    `Convertibles ${formatMoney(
      raisedBreakdown.convertibles.amount,
      raisedBreakdown.convertibles.currency,
      locale,
    )}${raisedBreakdown.convertiblesIncluded ? "" : " (not included)"}`,
  ].join(" · ");

  return (
    <>
      <header>
        <h3 className="font-medium">Overview</h3>
        <p className="text-sm text-muted-foreground">
          View your company{`'`}s captable overview
        </p>
      </header>

      <div className="grid gap-8 md:grid-cols-12">
        <div className="sm:col-span-12 md:col-span-6 lg:col-span-8">
          <section className="mt-6">
            <div className="grid grid-cols-2 gap-8 md:grid-cols-2 lg:grid-cols-3">
              <OverviewCard
                title="Amount raised"
                value={formatMoney(
                  overview.amountRaised.amount,
                  overview.amountRaised.currency,
                  locale,
                )}
                detail={raisedDetail}
              />
              <OverviewCard
                title="Diluted shares"
                value={formatShares(overview.fullyDilutedShares, locale)}
              />
              <OverviewCard
                title="Stakeholders"
                value={String(overview.stakeholderCount)}
              />
            </div>
          </section>

          <section className="mt-6">
            <DonutCard
              stakeholders={toDonutData(
                overview.ownershipByStakeholder,
                locale,
              )}
              shareClasses={toDonutData(overview.ownershipByShareClass, locale)}
            />
          </section>

          {group && (
            <section className="mt-6">
              <GroupStructureCard group={group} locale={locale} />
            </section>
          )}
        </div>

        <div className="mt-6 sm:col-span-12 md:col-span-6 lg:col-span-4">
          <ActivitiesCard
            publicId={publicId}
            className="border-none bg-transparent shadow-none"
          />
        </div>
      </div>

      <div className="mt-10">
        <h4 className="font-medium">Summary</h4>
        <p className="text-sm text-muted-foreground">
          Summary of your company{`'`}s captable as of {overview.asOf}
        </p>

        <SummaryTable
          rows={overview.summary}
          totalRaised={overview.amountRaised}
          locale={locale}
        />
      </div>
    </>
  );
};

export default OverviewPage;
