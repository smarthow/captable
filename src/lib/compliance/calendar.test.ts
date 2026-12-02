import { Decimal } from "@/lib/captable/decimal";
import { createTranslator } from "@/lib/i18n";
import type { ComplianceEvent } from "@/lib/jurisdictions";
import { brPack } from "@/lib/jurisdictions/br/pack";
import { contractContext } from "@/lib/jurisdictions/pack-contract";
import { describe, expect, test } from "vitest";
import {
  buildComplianceCalendar,
  calendarDateIn,
  dueText,
  timeZoneForJurisdiction,
} from "./calendar";

const day = (s: string) => new Date(`${s}T00:00:00Z`);
const asOf = new Date("2026-12-01T15:30:00Z");
const en = createTranslator("en-US");
const pt = createTranslator("pt-BR");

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
      code: "x.custom",
      title: "Overdue custom",
      dueDate: day("2026-11-15"),
      refs: ["m1"],
    }),
    event({
      code: "x.custom",
      title: "Far future",
      dueDate: day("2028-06-01"),
    }),
  ];

  test("groups overdue, due soon and upcoming within the horizon", () => {
    const cal = buildComplianceCalendar(events, asOf, en);
    expect(cal.overdue.map((r) => [r.label, r.daysUntil, r.status])).toEqual([
      ["Overdue custom", -16, "overdue"],
    ]);
    expect(cal.upcoming.map((r) => [r.code, r.daysUntil, r.status])).toEqual([
      ["us-de.83b_election", 20, "due-soon"],
      ["us-de.annual_report_franchise_tax", 90, "upcoming"],
    ]);
    expect(cal.upcoming[0]?.label).toBe("83(b) election – Founder One");
    expect(cal.hiddenCount).toBe(0);
  });

  test("caps overdue and upcoming rows, counting what is hidden", () => {
    const many = Array.from({ length: 7 }, (_, i) =>
      event({
        code: "x.custom",
        title: `Late ${i}`,
        dueDate: day(`2026-11-0${i + 1}`),
      }),
    );
    const cal = buildComplianceCalendar([...many, ...events], asOf, en, {
      upcomingLimit: 1,
    });
    expect(cal.overdue).toHaveLength(5);
    expect(cal.upcoming).toHaveLength(1);
    // 3 overdue (8 - 5) + 1 upcoming (2 - 1)
    expect(cal.hiddenCount).toBe(4);
  });

  test("BR pack rows: translated instrument, amount by locale, no raw codes", () => {
    const brEvents = brPack.complianceEvents(
      contractContext({
        jurisdictionCode: "BR",
        entityType: "LTDA",
        asOf,
        convertibles: [
          {
            id: "m1",
            stakeholderId: "sh_1",
            kind: "CONVERTIBLE_NOTE",
            templateCode: "BR_MUTUO_CONVERSIVEL",
            principal: new Decimal("100000"),
            currency: "BRL",
            issueDate: day("2025-01-15"),
            maturityDate: day("2026-11-20"),
          },
        ],
        corporateActs: [
          {
            id: "a1",
            kind: "Aumento de capital",
            date: day("2026-11-20"),
            registeredAt: null,
          },
        ],
      }),
    );
    const cal = buildComplianceCalendar(brEvents, asOf, pt, {
      locale: "pt-BR",
      timeZone: "America/Sao_Paulo",
    });
    const labels = [...cal.overdue, ...cal.upcoming].map((r) => r.label);
    const maturity = labels.find((l) => l.startsWith("Vencimento"));
    expect(maturity).toContain("Mútuo conversível");
    expect(maturity).toMatch(/R\$\s100\.000,00/);
    const junta = labels.find((l) => l.startsWith("Arquivamento"));
    expect(junta).toContain("Aumento de capital");
    expect(junta).toContain("assinado em");
    for (const l of labels) {
      expect(l).not.toContain("BR_MUTUO_CONVERSIVEL");
      expect(l).not.toContain("2026-11-20");
    }
  });

  test("'today' is the jurisdiction's calendar day (BRT evening)", () => {
    const due = [
      event({ code: "x.custom", title: "Due", dueDate: day("2026-12-01") }),
    ];
    // 22:30 and 23:59 BRT on 01/12 are already 02/12 in UTC.
    for (const instant of ["2026-12-02T01:30:00Z", "2026-12-02T02:59:59Z"]) {
      const brt = buildComplianceCalendar(due, new Date(instant), en, {
        timeZone: timeZoneForJurisdiction("BR"),
      });
      expect(brt.upcoming[0]?.daysUntil).toBe(0);
      const utc = buildComplianceCalendar(due, new Date(instant), en);
      expect(utc.overdue[0]?.daysUntil).toBe(-1);
    }
    // 00:00 BRT on 02/12: now overdue in São Paulo too.
    const next = buildComplianceCalendar(
      due,
      new Date("2026-12-02T03:00:00Z"),
      en,
      { timeZone: "America/Sao_Paulo" },
    );
    expect(next.overdue[0]?.daysUntil).toBe(-1);
  });

  test("time zones per jurisdiction", () => {
    expect(timeZoneForJurisdiction("US-DE")).toBe("America/New_York");
    expect(timeZoneForJurisdiction("BR")).toBe("America/Sao_Paulo");
    expect(timeZoneForJurisdiction("GENERIC")).toBe("UTC");
    expect(timeZoneForJurisdiction(null)).toBe("UTC");
    expect(
      calendarDateIn(new Date("2026-12-02T01:30:00Z"), "America/Sao_Paulo"),
    ).toBe("2026-12-01");
  });
});

describe("dueText", () => {
  test("today, singular and plural in both languages", () => {
    expect(dueText(en, 0)).toBe("due today");
    expect(dueText(en, 1)).toBe("in 1 day");
    expect(dueText(en, 5)).toBe("in 5 days");
    expect(dueText(en, -1)).toBe("1 day overdue");
    expect(dueText(pt, 1)).toBe("em 1 dia");
    expect(dueText(pt, -1)).toBe("1 dia em atraso");
    expect(dueText(pt, -3)).toBe("3 dias em atraso");
  });
});
