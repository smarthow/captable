import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import type { PackWarningView } from "@/lib/fundraise/types";
import { cn } from "@/lib/utils";
import { RiAlertLine, RiErrorWarningLine } from "@remixicon/react";

/** Renders warnings produced by the company's jurisdiction pack. */
export function PackWarnings({
  warnings,
  className,
}: {
  warnings: PackWarningView[];
  className?: string;
}) {
  if (!warnings.length) return null;

  const blocking = warnings.some((w) => w.severity === "error");

  return (
    <Alert
      variant={blocking ? "destructive" : "default"}
      className={cn(!blocking && "border-yellow-300 bg-yellow-50", className)}
      data-testid="pack-warnings"
    >
      {blocking ? (
        <RiErrorWarningLine className="h-4 w-4" />
      ) : (
        <RiAlertLine className="h-4 w-4" />
      )}
      <AlertTitle>
        {blocking
          ? "This round cannot be recorded yet"
          : "Review before recording"}
      </AlertTitle>
      <AlertDescription>
        <ul className="mt-2 flex flex-col gap-y-2">
          {warnings.map((w) => (
            <li key={`${w.code}-${w.message}`} className="flex gap-x-2">
              <Badge
                variant={
                  w.severity === "error"
                    ? "destructive"
                    : w.severity === "warning"
                      ? "warning"
                      : "info"
                }
                className="h-5 shrink-0"
              >
                {w.jurisdictionCode ?? w.severity}
              </Badge>
              <span className="text-sm">{w.message}</span>
            </li>
          ))}
        </ul>
      </AlertDescription>
    </Alert>
  );
}
