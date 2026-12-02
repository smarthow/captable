import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import type {
  CapTableViewModel,
  CapTableWarningSeverity,
} from "@/lib/captable-view/types";
import {
  RiAlertLine,
  RiErrorWarningLine,
  RiInformationLine,
} from "@remixicon/react";

const TITLES: Record<CapTableWarningSeverity, string> = {
  error: "Action required",
  warning: "Attention",
  info: "Note",
};

const ICONS = {
  error: RiErrorWarningLine,
  warning: RiAlertLine,
  info: RiInformationLine,
} as const;

/** Renders the jurisdiction-pack and engine warnings for the current view. */
const CapTableWarnings = ({ view }: { view: CapTableViewModel }) => {
  if (view.warnings.length === 0) {
    return null;
  }

  return (
    <div className="flex flex-col gap-2" data-testid="captable-warnings">
      {view.warnings.map((warning, index) => {
        const Icon = ICONS[warning.severity];

        return (
          <Alert
            key={`${warning.code}-${warning.shareClassId ?? index}`}
            variant={warning.severity === "error" ? "destructive" : "default"}
            role={warning.severity === "error" ? "alert" : "status"}
            data-severity={warning.severity}
          >
            <Icon className="h-4 w-4" />
            <AlertTitle>{TITLES[warning.severity]}</AlertTitle>
            <AlertDescription>{warning.message}</AlertDescription>
          </Alert>
        );
      })}
    </div>
  );
};

export default CapTableWarnings;
