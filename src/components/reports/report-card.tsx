"use client";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type ReportFormState,
  filenameFromDisposition,
  initialFormState,
  missingRequired,
  reportDownloadUrl,
} from "@/lib/reports/client";
import type { ReportSummary } from "@/lib/reports/registry";
import type { ReportFormat } from "@/lib/reports/types";
import { RiFileDownloadLine } from "@remixicon/react";
import { useId, useState } from "react";
import { toast } from "sonner";

const FORMAT_LABEL: Record<ReportFormat, string> = {
  pdf: "PDF",
  csv: "CSV",
  xlsx: "Excel (XLSX)",
};

type ReportCardProps = {
  publicId: string;
  report: ReportSummary;
};

const ReportCard = ({ publicId, report }: ReportCardProps) => {
  const id = useId();
  const [state, setState] = useState<ReportFormState>(() =>
    initialFormState(report),
  );
  const [loading, setLoading] = useState(false);

  const setValue = (name: string, value: string) =>
    setState((s) => ({ ...s, values: { ...s.values, [name]: value } }));

  const onDownload = async () => {
    const missing = missingRequired(report, state);
    if (missing.length) {
      toast.error(`Please fill in: ${missing.join(", ")}`);
      return;
    }
    setLoading(true);
    try {
      const response = await fetch(reportDownloadUrl(publicId, report, state));
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as {
          message?: string;
        } | null;
        toast.error(
          body?.message ?? "Failed to generate the report, please try again.",
        );
        return;
      }
      const filename = filenameFromDisposition(
        response.headers.get("Content-Disposition"),
        `${report.id}.${state.format}`,
      );
      const url = URL.createObjectURL(await response.blob());
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = filename;
      document.body.appendChild(anchor);
      anchor.click();
      anchor.remove();
      URL.revokeObjectURL(url);
    } catch {
      toast.error("Failed to generate the report, please try again.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <Card className="flex flex-col">
      <CardHeader>
        <div className="flex items-start justify-between gap-2">
          <CardTitle className="text-base font-medium">
            {report.title}
          </CardTitle>
          {report.source !== "core" ? (
            <Badge variant="info" title="Jurisdiction-specific report">
              {report.source}
            </Badge>
          ) : null}
        </div>
        <CardDescription className="text-sm">
          {report.description}
        </CardDescription>
      </CardHeader>

      <CardContent className="flex flex-1 flex-col gap-3">
        {report.fields.map((field) => (
          <div key={field.name} className="grid gap-1.5">
            <Label htmlFor={`${id}-${field.name}`}>
              {field.label}
              {field.kind !== "select" && field.currency
                ? ` (${field.currency})`
                : ""}
            </Label>
            {field.kind === "select" ? (
              <Select
                value={state.values[field.name] ?? ""}
                onValueChange={(value) => setValue(field.name, value)}
              >
                <SelectTrigger id={`${id}-${field.name}`}>
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {field.options.map((option) => (
                    <SelectItem key={option.value} value={option.value}>
                      {option.label}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            ) : (
              <Input
                id={`${id}-${field.name}`}
                type={field.kind === "date" ? "date" : "text"}
                inputMode={field.kind === "decimal" ? "decimal" : undefined}
                pattern={
                  field.kind === "decimal" ? "\\d+(\\.\\d+)?" : undefined
                }
                required={field.required}
                value={state.values[field.name] ?? ""}
                onChange={(e) => setValue(field.name, e.target.value)}
              />
            )}
            {field.help ? (
              <p className="text-xs text-muted-foreground">{field.help}</p>
            ) : null}
          </div>
        ))}

        <div className="grid grid-cols-2 gap-3">
          {report.supportsAsOf ? (
            <div className="grid gap-1.5">
              <Label htmlFor={`${id}-asOf`}>As of</Label>
              <Input
                id={`${id}-asOf`}
                type="date"
                value={state.asOf}
                onChange={(e) =>
                  setState((s) => ({ ...s, asOf: e.target.value }))
                }
              />
            </div>
          ) : null}
          <div className="grid gap-1.5">
            <Label htmlFor={`${id}-format`}>Format</Label>
            <Select
              value={state.format}
              onValueChange={(value) =>
                setState((s) => ({ ...s, format: value as ReportFormat }))
              }
            >
              <SelectTrigger id={`${id}-format`}>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {report.formats.map((format) => (
                  <SelectItem key={format} value={format}>
                    {FORMAT_LABEL[format]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
        </div>
      </CardContent>

      <CardFooter>
        <Button
          variant="outline"
          size="sm"
          loading={loading}
          loadingText="Generating..."
          onClick={onDownload}
        >
          <RiFileDownloadLine className="mr-2 h-4 w-4" />
          Download
        </Button>
      </CardFooter>
    </Card>
  );
};

export default ReportCard;
