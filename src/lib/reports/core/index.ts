import type { AnyReportDefinition } from "../types";
import { captableDetailedReport, captableSummaryReport } from "./captable";
import {
  securitiesLedgerReport,
  stakeholdersReport,
  vestingScheduleReport,
} from "./registers";

/** Reports available to every company regardless of jurisdiction pack. */
export const CORE_REPORTS: readonly AnyReportDefinition[] = [
  captableSummaryReport,
  captableDetailedReport,
  securitiesLedgerReport,
  stakeholdersReport,
  vestingScheduleReport,
];
