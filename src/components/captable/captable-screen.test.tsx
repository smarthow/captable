import {
  emptyFixture,
  fullyDilutedFixture,
  outstandingFixture,
} from "@/lib/captable-view/__fixtures__/captable-view";
import type { CapTableViewModel } from "@/lib/captable-view/types";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, test, vi } from "vitest";
import { CapTableControls } from "./captable-controls";
import CapTableMatrix from "./captable-matrix";
import CapTableScreen from "./captable-screen";
import CapTableWarnings from "./captable-warnings";
import ConvertiblesProFormaSection from "./convertibles-pro-forma";
import ShareClassCapacity from "./share-class-capacity";

/** First element of a fixture array; fails loudly instead of using `!`. */
const firstOf = <T,>(items: readonly T[]): T => {
  const [item] = items;
  if (item === undefined) throw new Error("fixture is missing an element");
  return item;
};

// Static-markup helpers: keeps component tests free of a DOM dependency.
type Rendered = { html: string; textContent: string };

const decode = (html: string) =>
  html
    .replace(/<[^>]+>/g, "")
    .replace(/&quot;/g, '"')
    .replace(/&#x27;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&amp;/g, "&");

const text = (html: string | undefined) =>
  decode(html ?? "")
    .replace(/\s+/g, " ")
    .trim();

const render = (node: React.ReactElement): Rendered => {
  const html = renderToStaticMarkup(node);
  return { html, textContent: text(html) };
};

const cellsOf = (rowHtml: string) =>
  Array.from(rowHtml.matchAll(/<t[dh][^>]*>([\s\S]*?)<\/t[dh]>/g)).map(
    (match) => text(match[1]),
  );

const rowsOf = (html: string) =>
  html
    .split(/<tr[^>]*>/)
    .slice(1)
    .map((row) => row.split("</tr>")[0] ?? "");

const headers = (root: Rendered) =>
  cellsOf(root.html.split("<thead")[1]?.split("</thead>")[0] ?? "");

const rowCells = (root: Rendered, firstCell: string) =>
  rowsOf(root.html)
    .map(cellsOf)
    .find((cells) => cells[0] === firstCell) ?? [];

const hasTestId = (root: Rendered, id: string) =>
  root.html.includes(`data-testid="${id}"`);

const attributesOf = (root: Rendered, tagPattern: RegExp) => {
  const tag = root.html.match(tagPattern)?.[0] ?? "";
  return Object.fromEntries(
    Array.from(tag.matchAll(/([\w-]+)(?:="([^"]*)")?/g))
      .slice(1)
      .map((match) => [match[1], match[2] ?? ""]),
  );
};

describe("CapTableMatrix", () => {
  test("fully-diluted view shows options, warrants, convertibles, pool and totals", () => {
    const root = render(<CapTableMatrix view={fullyDilutedFixture} />);

    expect(headers(root)).toEqual([
      "Stakeholder",
      "Relationship",
      "Common",
      "Series Seed Preferred",
      "Options",
      "Warrants",
      "Convertibles",
      "Fully diluted",
      "Ownership",
      "Invested",
    ]);
    expect(rowCells(root, "Ada Placeholder")).toEqual([
      "Ada Placeholder",
      "Founder",
      "4,000,000",
      "—",
      "—",
      "—",
      "—",
      "4,000,000",
      "39.02%",
      "$40.00",
    ]);
    expect(rowCells(root, "Angel Testperson")).toEqual([
      "Angel Testperson",
      "Investor",
      "—",
      "—",
      "—",
      "—",
      "500,000",
      "500,000",
      "4.88%",
      "$0.00",
    ]);
    expect(rowCells(root, "Unallocated pool")).toEqual([
      "Unallocated pool",
      "Available for grants",
      "—",
      "—",
      "—",
      "—",
      "—",
      "600,000",
      "5.85%",
      "—",
    ]);
    expect(rowCells(root, "Total")).toEqual([
      "Total",
      "7,000,000",
      "1,500,000",
      "400,000",
      "—",
      "750,000",
      "10,250,000",
      "100.00%",
      "$1,500,100.00Total invested (all-time)",
    ]);
  });

  test("outstanding view hides options, warrants, convertibles and pool", () => {
    const root = render(<CapTableMatrix view={outstandingFixture} />);

    expect(headers(root)).toEqual([
      "Stakeholder",
      "Relationship",
      "Common",
      "Series Seed Preferred",
      "Outstanding",
      "Ownership",
      "Invested",
    ]);
    expect(root.textContent).not.toContain("Unallocated pool");
    expect(rowCells(root, "Sample Ventures I, L.P.")).toEqual([
      "Sample Ventures I, L.P.",
      "Investor",
      "—",
      "1,500,000",
      "1,500,000",
      "17.65%",
      "$1,500,000.00",
    ]);
  });

  test("formats amounts in the company's functional currency and locale", () => {
    const brl: CapTableViewModel = {
      ...fullyDilutedFixture,
      currency: "BRL",
      locale: "pt-BR",
      rows: fullyDilutedFixture.rows.map((row) => ({
        ...row,
        invested: row.invested && { ...row.invested, currency: "BRL" },
      })),
    };
    const cells = rowCells(
      render(<CapTableMatrix view={brl} />),
      "Sample Ventures I, L.P.",
    );

    expect(cells).toContain("1.500.000");
    expect(cells.at(-1)?.replace(/\s/g, " ")).toBe("R$ 1.500.000,00");
  });

  test("never shows a precision-losing value for huge share counts", () => {
    const huge: CapTableViewModel = {
      ...fullyDilutedFixture,
      totals: { ...fullyDilutedFixture.totals, total: "9007199254740993" },
    };
    expect(render(<CapTableMatrix view={huge} />).textContent).toContain(
      "9,007,199,254,740,993",
    );
  });
});

describe("ShareClassCapacity", () => {
  test("lists authorized/issued/reserved/available with the pack status", () => {
    const root = render(<ShareClassCapacity view={fullyDilutedFixture} />);

    expect(rowCells(root, "Common")).toEqual([
      "Common",
      "10,000,000",
      "7,000,000",
      "1,000,000",
      "2,000,000",
      "Within limit",
    ]);
    expect(rowCells(root, "Series Seed Preferred")).toEqual([
      "Series Seed Preferred",
      "1,600,000",
      "1,500,000",
      "0",
      "100,000",
      "Near limit",
    ]);
  });

  test("renders the pack's over-limit status as given", () => {
    const over: CapTableViewModel = {
      ...fullyDilutedFixture,
      shareClasses: [
        {
          ...firstOf(fullyDilutedFixture.shareClasses),
          available: "0",
          usage: "over-limit",
        },
      ],
    };
    const cells = rowCells(
      render(<ShareClassCapacity view={over} />),
      "Common",
    );
    expect(cells.slice(-2)).toEqual(["0", "Over limit"]);
  });

  test("renders nothing without share classes", () => {
    expect(
      renderToStaticMarkup(<ShareClassCapacity view={emptyFixture} />),
    ).toBe("");
  });
});

describe("ConvertiblesProFormaSection", () => {
  test("shows each instrument with its conversion terms and assumptions", () => {
    const root = render(
      <ConvertiblesProFormaSection view={fullyDilutedFixture} />,
    );

    expect(rowCells(root, "Post-money SAFESAFE-01")).toEqual([
      "Post-money SAFESAFE-01",
      "Angel Testperson",
      "$500,000.00",
      "—",
      "$1.00Valuation cap",
      "500,000",
      "—",
      "Valuation cap$10,000,000.00Discount20.00%",
    ]);
    expect(root.textContent).toContain("Interest rate5.00%");
    expect(root.textContent).toContain("Maturity dateJun 30, 2027");
    expect(root.textContent).toContain("included in the fully-diluted total");
  });

  test("global conversion assumptions are visible", () => {
    const root = render(
      <ConvertiblesProFormaSection view={fullyDilutedFixture} />,
    );
    const assumptions = text(
      root.html
        .split('data-testid="conversion-assumptions"')[1]
        ?.split("<table")[0],
    );

    expect(assumptions).toContain(
      "Conversion scenarioPriced round at a pre-money valuation equal to the lowest valuation cap",
    );
    expect(assumptions).toContain("Assumed round price per share$1.25");
    expect(assumptions).toContain("Conversion dateNov 30, 2026");
    expect(assumptions).toContain("Accrued interestNot included");
  });

  test("shows a dash for instruments that cannot convert, and states when not in totals", () => {
    const [, ...rest] = fullyDilutedFixture.convertibles.rows;
    const first = firstOf(fullyDilutedFixture.convertibles.rows);
    const view: CapTableViewModel = {
      ...fullyDilutedFixture,
      convertibles: {
        ...fullyDilutedFixture.convertibles,
        includedInFullyDiluted: false,
        rows: [
          {
            ...first,
            asConvertedShares: null,
            conversionPrice: null,
            ownership: "0.05",
          },
          ...rest,
        ],
      },
    };
    const root = render(<ConvertiblesProFormaSection view={view} />);

    expect(rowCells(root, "Post-money SAFESAFE-01").slice(4, 7)).toEqual([
      "—Valuation cap",
      "—",
      "5.00%",
    ]);
    expect(root.textContent).toContain("Illustrative conversion");
  });

  test("renders nothing without convertibles", () => {
    expect(
      renderToStaticMarkup(<ConvertiblesProFormaSection view={emptyFixture} />),
    ).toBe("");
  });
});

describe("CapTableWarnings", () => {
  test("renders pack warnings verbatim with their severity", () => {
    const root = render(
      <CapTableWarnings
        view={{
          ...fullyDilutedFixture,
          warnings: [
            ...fullyDilutedFixture.warnings,
            {
              code: "AUTHORIZED_EXCEEDED",
              severity: "error",
              message: "Common exceeds its authorized shares.",
            },
          ],
        }}
      />,
    );
    const alerts = Array.from(
      root.html.matchAll(/role="(\w+)"[^>]*data-severity="(\w+)"/g),
    ).map((match) => [match[2], match[1]]);

    expect(alerts).toEqual([
      ["warning", "status"],
      ["error", "alert"],
    ]);
    expect(root.textContent).toContain("93.75% of its authorized shares");
  });

  test("renders nothing when there are no warnings", () => {
    expect(renderToStaticMarkup(<CapTableWarnings view={emptyFixture} />)).toBe(
      "",
    );
  });
});

describe("CapTableControls", () => {
  const props = {
    mode: "fully-diluted" as const,
    asOf: "2026-11-30",
    maxDate: "2026-12-01",
    currency: "USD",
    onModeChange: vi.fn(),
    onAsOfChange: vi.fn(),
    onExport: vi.fn(),
  };

  test("marks the active view and constrains the date picker", () => {
    const root = render(<CapTableControls {...props} />);
    const pressed = Array.from(
      root.html.matchAll(
        /<button[^>]*aria-pressed="(\w+)"[^>]*>([\s\S]*?)<\/button>/g,
      ),
    ).map((match) => [text(match[2]), match[1]]);
    const date = attributesOf(root, /<input[^>]*type="date"[^>]*>/);

    expect(pressed).toEqual([
      ["Outstanding", "false"],
      ["Fully diluted", "true"],
    ]);
    expect(date.value).toBe("2026-11-30");
    expect(date.max).toBe("2026-12-01");
    expect(root.textContent).toContain("Amounts in USD");
  });

  test("disables export while a download is in progress", () => {
    const root = render(<CapTableControls {...props} exporting />);
    const exportButton = Array.from(
      root.html.matchAll(/<button([^>]*)>([\s\S]*?)<\/button>/g),
    ).find((match) => text(match[2]).startsWith("Exporting"));
    expect(exportButton?.[1]).toMatch(/\bdisabled=""/);
  });
});

describe("CapTableScreen", () => {
  test("composes toolbar, warnings and all sections", () => {
    const root = render(
      <CapTableScreen
        view={fullyDilutedFixture}
        toolbar={<div data-testid="toolbar" />}
      />,
    );

    for (const id of [
      "toolbar",
      "captable-warnings",
      "captable-matrix",
      "share-class-capacity",
      "convertibles-pro-forma",
    ]) {
      expect(hasTestId(root, id), id).toBe(true);
    }
    expect(root.html).toContain('<time dateTime="2026-11-30">');
    expect(root.textContent).toContain("Fully-diluted ownership");
  });

  test("shows the empty state and keeps the toolbar when nothing is issued", () => {
    const root = render(
      <CapTableScreen
        view={emptyFixture}
        toolbar={<div data-testid="toolbar" />}
        emptyAction={<a href="/x">Issue shares</a>}
      />,
    );

    expect(hasTestId(root, "toolbar")).toBe(true);
    expect(hasTestId(root, "captable-matrix")).toBe(false);
    expect(root.textContent).toContain("No equity as of this date");
    expect(root.textContent).toContain("Issue shares");
  });
});
