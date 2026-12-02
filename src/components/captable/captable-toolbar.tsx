"use client";

import type { CapTableViewMode } from "@/lib/captable-view/types";
import { api } from "@/trpc/react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { CapTableControls } from "./captable-controls";

type CapTableToolbarProps = {
  mode: CapTableViewMode;
  asOf: string;
  maxDate: string;
  currency: string;
};

const downloadText = (filename: string, content: string, mime: string) => {
  const url = URL.createObjectURL(new Blob([content], { type: mime }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  URL.revokeObjectURL(url);
};

/**
 * Keeps the view mode and "as of" date in the URL so the server component
 * re-renders the cap table, and downloads the CSV produced by the server.
 */
const CapTableToolbar = ({
  mode,
  asOf,
  maxDate,
  currency,
}: CapTableToolbarProps) => {
  const router = useRouter();
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const exportCsv = api.captable.exportCsv.useMutation();
  const [isPending, startTransition] = useTransition();

  const navigate = (next: { mode?: CapTableViewMode; asOf?: string }) => {
    const params = new URLSearchParams(searchParams?.toString());
    params.set("mode", next.mode ?? mode);
    params.set("asOf", next.asOf ?? asOf);
    startTransition(() => {
      router.push(`${pathname}?${params.toString()}`, { scroll: false });
    });
  };

  const onExport = async () => {
    try {
      const { filename, content } = await exportCsv.mutateAsync({
        mode,
        asOf,
      });
      downloadText(filename, content, "text/csv;charset=utf-8");
    } catch {
      toast.error("Could not export the cap table. Please try again.");
    }
  };

  return (
    <div aria-busy={isPending}>
      <CapTableControls
        mode={mode}
        asOf={asOf}
        maxDate={maxDate}
        currency={currency}
        exporting={exportCsv.isLoading}
        onModeChange={(value) => navigate({ mode: value })}
        onAsOfChange={(value) => navigate({ asOf: value })}
        onExport={onExport}
      />
    </div>
  );
};

export default CapTableToolbar;
