import EmptyState from "@/components/common/empty-state";
import { formatIsoDate } from "@/lib/captable-view/format";
import type { CapTableViewModel } from "@/lib/captable-view/types";
import { RiPieChartFill } from "@remixicon/react";
import CapTableMatrix from "./captable-matrix";
import CapTableWarnings from "./captable-warnings";
import ConvertiblesProFormaSection from "./convertibles-pro-forma";
import ShareClassCapacity from "./share-class-capacity";

type CapTableScreenProps = {
  view: CapTableViewModel;
  /** View toggle / date picker / export controls (client component). */
  toolbar: React.ReactNode;
  /** Shown instead of the tables when nothing has been issued yet. */
  emptyAction?: React.ReactNode;
};

/** Server-renderable cap table layout. Renders the view model as-is. */
const CapTableScreen = ({
  view,
  toolbar,
  emptyAction,
}: CapTableScreenProps) => {
  const fullyDiluted = view.mode === "fully-diluted";

  return (
    <div className="flex flex-col gap-y-6">
      <header>
        <h3 className="font-medium">Cap table</h3>
        <p className="text-sm text-muted-foreground">
          {fullyDiluted ? "Fully-diluted" : "Outstanding"} ownership by
          stakeholder and share class as of{" "}
          <time dateTime={view.asOf}>
            {formatIsoDate(view.asOf, view.locale)}
          </time>
        </p>
      </header>

      {toolbar}

      <CapTableWarnings view={view} />

      {view.isEmpty ? (
        <EmptyState
          icon={<RiPieChartFill />}
          title="No equity as of this date"
          subtitle="Issue shares, grant options or record a financing to see your ownership breakdown."
        >
          {emptyAction}
        </EmptyState>
      ) : (
        <>
          <CapTableMatrix view={view} />
          <ShareClassCapacity view={view} />
          <ConvertiblesProFormaSection view={view} />
        </>
      )}
    </div>
  );
};

export default CapTableScreen;
