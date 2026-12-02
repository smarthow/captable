import { Badge, type BadgeProps } from "@/components/ui/badge";
import type {
  ConvertibleNoteStatus,
  MaturityAlert,
} from "@/lib/captable/convertible-note";

const STATUS_VARIANT: Record<ConvertibleNoteStatus, BadgeProps["variant"]> = {
  DRAFT: "secondary",
  PENDING: "info",
  ACTIVE: "success",
  EXPIRED: "warning",
  CONVERTED: "outline",
  REPAID: "outline",
  CANCELLED: "destructive",
};

export const STATUS_LABEL: Record<ConvertibleNoteStatus, string> = {
  DRAFT: "Draft",
  PENDING: "Pending",
  ACTIVE: "Active",
  EXPIRED: "Matured",
  CONVERTED: "Converted",
  REPAID: "Repaid",
  CANCELLED: "Cancelled",
};

export function NoteStatusBadge({ status }: { status: ConvertibleNoteStatus }) {
  return <Badge variant={STATUS_VARIANT[status]}>{STATUS_LABEL[status]}</Badge>;
}

export function maturityAlertLabel(alert: MaturityAlert): string {
  const days = alert.daysToMaturity;
  if (alert.level === "OVERDUE") {
    return `Overdue by ${-days} day${days === -1 ? "" : "s"}`;
  }
  if (days === 0) return "Matures today";
  return `Matures in ${days} day${days === 1 ? "" : "s"}`;
}

export function MaturityAlertBadge({ alert }: { alert: MaturityAlert | null }) {
  if (!alert) return null;
  return (
    <Badge variant={alert.level === "DUE_60" ? "warning" : "destructive"}>
      {maturityAlertLabel(alert)}
    </Badge>
  );
}
