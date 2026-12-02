import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  type CalendarRow,
  type CalendarStatus,
  type ComplianceCalendar,
  dueText,
} from "@/lib/compliance/calendar";
import { createTranslator } from "@/lib/i18n";

type Props = {
  calendar: ComplianceCalendar;
  locale: string;
};

const BADGE: Record<CalendarStatus, "destructive" | "warning" | "info"> = {
  overdue: "destructive",
  "due-soon": "warning",
  upcoming: "info",
};

const STATUS_KEY = {
  overdue: "compliance.overdue",
  "due-soon": "compliance.dueSoon",
  upcoming: "compliance.upcoming",
} as const;

const formatDate = (iso: string, locale: string) =>
  new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(`${iso}T00:00:00Z`));

/** Upcoming and overdue legal deadlines computed by the jurisdiction pack. */
const ComplianceCalendarCard = ({ calendar, locale }: Props) => {
  const t = createTranslator(locale);
  const rows: CalendarRow[] = [...calendar.overdue, ...calendar.upcoming];

  return (
    <Card data-testid="compliance-calendar">
      <CardHeader>
        <CardTitle className="text-base">{t("compliance.title")}</CardTitle>
        <CardDescription>{t("compliance.description")}</CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {t("compliance.empty")}
          </p>
        ) : (
          <ul className="space-y-3">
            {rows.map((row) => (
              <li
                key={row.key}
                className="flex items-start justify-between gap-4"
                data-testid="compliance-event"
              >
                <div className="min-w-0">
                  <p className="text-sm font-medium">{row.label}</p>
                  <p className="text-xs text-muted-foreground">
                    {formatDate(row.dueDate, locale)} ·{" "}
                    {dueText(t, row.daysUntil)}
                    {row.reference ? ` · ${row.reference}` : ""}
                  </p>
                </div>
                <Badge variant={BADGE[row.status]} className="shrink-0">
                  {t(STATUS_KEY[row.status])}
                </Badge>
              </li>
            ))}
          </ul>
        )}
        {calendar.hiddenCount > 0 ? (
          <p className="mt-3 text-xs text-muted-foreground">
            {t("compliance.more", { count: calendar.hiddenCount })}
          </p>
        ) : null}
      </CardContent>
    </Card>
  );
};

export default ComplianceCalendarCard;
