import { createTranslator } from "@/lib/i18n";
import type { ComplianceEvent } from "@/lib/jurisdictions";
import { describe, expect, test } from "vitest";
import { buildComplianceCalendar, dueText } from "./calendar";

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const asOf = new Date("2026-12-01T15:30:00Z");

const event = (e: Partial<ComplianceEvent>): ComplianceEvent => ({
  code: "us-de.annual_report_franchise_tax",
  title: "Delaware annual report and franchise tax",
  dueDate: day("2027-03-01"),
  severity: "info",
  ...e,
});

describe("buildComplianceCalendar", () => {
  const events = [
    event({}),
    event({
      code: "us-de.83b_election",
      title: "83(b) election – Founder One",
      params: { name: "Founder One" },
      dueDate: day("2026-12-21"),
      refs: ["g1"],
    }),
    event({
      code: "br.convertible_maturity",
      title: "Vencimento – Mútuo A",
      params: { title: "Mútuo A" },
      dueDate: day("2026-11-15"),
      refs: ["m1"],
    }),
    event({
      code: "x.unknown",
      title: "Far future",
      dueDate: day("2028-06-01"),
    }),
  ];

  test("groups overdue, due soon and upcoming within the horizon", () => {
    const cal = buildComplianceCalendar(
      events,
      asOf,
      createTranslator("en-US"),
    );
    expect(cal.overdue.map((r) => [r.code, r.daysUntil, r.status])).toEqual([
      ["br.convertible_maturity", -16, "overdue"],
    ]);
    expect(cal.upcoming.map((r) => [r.code, r.daysUntil, r.status])).toEqual([
      ["us-de.83b_election", 20, "due-soon"],
      ["us-de.annual_report_franchise_tax", 90, "upcoming"],
    ]);
    expect(cal.hiddenCount).toBe(0);
  });

  test("translates by code and params; unknown codes keep the pack title", () => {
    const pt = buildComplianceCalendar(
      [
        ...events,
        event({
          code: "x.unknown",
          title: "Custom",
          dueDate: day("2026-12-05"),
        }),
      ],
      asOf,
      createTranslator("pt-BR"),
    );
    const labels = [...pt.overdue, ...pt.upcoming].map((r) => r.label);
    expect(labels).toContain("Vencimento – Mútuo A");
    expect(labels).toContain("Eleição 83(b) – Founder One");
    expect(labels).toContain("Custom");
  });

  test("always shows overdue rows and caps the rest", () => {
    const cal = buildComplianceCalendar(
      events,
      asOf,
      createTranslator("en-US"),
      {
        limit: 2,
      },
    );
    expect(cal.overdue).toHaveLength(1);
    expect(cal.upcoming).toHaveLength(1);
    expect(cal.hiddenCount).toBe(1);
  });

  test("dates are UTC calendar days", () => {
    const cal = buildComplianceCalendar(
      [event({ dueDate: day("2026-12-01") })],
      asOf,
      createTranslator("en-US"),
    );
    expect(cal.upcoming[0]).toMatchObject({
      dueDate: "2026-12-01",
      daysUntil: 0,
    });
  });
});

describe("dueText", () => {
  test("today, days left and overdue in both languages", () => {
    const en = createTranslator("en-US");
    const pt = createTranslator("pt-BR");
    expect(dueText(en, 0)).toBe("due today");
    expect(dueText(en, 5)).toBe("in 5 days");
    expect(dueText(pt, -3)).toBe("3 dias em atraso");
  });
});
