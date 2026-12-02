import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { CapTableViewMode } from "@/lib/captable-view/types";
import { cn } from "@/lib/utils";
import { RiDownloadLine } from "@remixicon/react";

const MODE_OPTIONS: { value: CapTableViewMode; label: string }[] = [
  { value: "outstanding", label: "Outstanding" },
  { value: "fully-diluted", label: "Fully diluted" },
];

export type CapTableControlsProps = {
  mode: CapTableViewMode;
  asOf: string;
  /** Latest selectable date (today, in the server's calendar). */
  maxDate: string;
  currency: string;
  exporting?: boolean;
  onModeChange: (mode: CapTableViewMode) => void;
  onAsOfChange: (asOf: string) => void;
  onExport: () => void;
};

/** Stateless toolbar: view toggle, "as of" picker and CSV export. */
export const CapTableControls = ({
  mode,
  asOf,
  maxDate,
  currency,
  exporting = false,
  onModeChange,
  onAsOfChange,
  onExport,
}: CapTableControlsProps) => (
  <div
    className="flex flex-wrap items-end justify-between gap-3"
    data-testid="captable-controls"
  >
    <div className="flex flex-wrap items-end gap-3">
      <fieldset>
        <legend className="mb-1.5 text-sm font-medium">View</legend>
        <div className="inline-flex rounded-md border p-0.5">
          {MODE_OPTIONS.map((option) => (
            <Button
              key={option.value}
              type="button"
              size="sm"
              variant={mode === option.value ? "secondary" : "ghost"}
              aria-pressed={mode === option.value}
              className={cn(mode === option.value && "shadow-sm")}
              onClick={() => onModeChange(option.value)}
            >
              {option.label}
            </Button>
          ))}
        </div>
      </fieldset>

      <div>
        <Label htmlFor="captable-as-of" className="mb-1.5 block">
          As of
        </Label>
        <Input
          id="captable-as-of"
          type="date"
          className="h-9 w-44"
          value={asOf}
          max={maxDate}
          required
          onChange={(event) => {
            if (event.target.value) {
              onAsOfChange(event.target.value);
            }
          }}
        />
      </div>

      <p className="pb-2 text-xs text-muted-foreground">
        Amounts in {currency}
      </p>
    </div>

    <Button
      type="button"
      variant="outline"
      size="sm"
      disabled={exporting}
      onClick={onExport}
    >
      <RiDownloadLine className="mr-2 h-4 w-4" aria-hidden />
      {exporting ? "Exporting…" : "Export CSV"}
    </Button>
  </div>
);
