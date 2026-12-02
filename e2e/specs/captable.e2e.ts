/**
 * Cap table page (W4, PR #17) — Playwright spec for W9's e2e harness.
 *
 * Drop into `e2e/specs/captable.e2e.ts` on the harness branch. Uses the
 * fictional `usStartup` scenario (two founders, Series Seed, option pool,
 * SAFE-01/SAFE-02) and the harness helpers. Selectors rely on the stable
 * `data-testid`s rendered by the page:
 *   captable-controls, captable-matrix, share-class-capacity,
 *   convertibles-pro-forma, conversion-assumptions, captable-warnings.
 */
import { readFile } from "node:fs/promises";
import { type Locator, type Page, expect, test } from "@playwright/test";
import { scenarios } from "../fixtures/scenarios";
import { nameOf, openCompanyPage } from "../support/pages";
import { authFile, companyPath } from "../support/scenario";

const scenario = scenarios.usStartup;

test.use({ storageState: authFile(scenario) });

const dayBefore = (isoDate: string) => {
  const date = new Date(`${isoDate}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - 1);
  return date.toISOString().slice(0, 10);
};

const escapeRegExp = (value: string) =>
  value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Column header by its exact text. Uses `thead th` rather than the
 * `columnheader` role, which Playwright does not assign to these headers.
 */
const header = (scope: Locator, name: string) =>
  scope
    .locator("thead th")
    .filter({ hasText: new RegExp(`^\\s*${escapeRegExp(name)}\\s*$`) });

const openCapTable = (page: Page) =>
  openCompanyPage(page, scenario, "captable", "Cap table");

test.describe("Cap table page", () => {
  test("fully-diluted matrix lists holders, classes, pool and totals", async ({
    page,
  }) => {
    await openCapTable(page);
    const matrix = page.getByTestId("captable-matrix");

    for (const shareClass of scenario.shareClasses) {
      await expect(header(matrix, shareClass.name)).toBeVisible();
    }
    for (const column of [
      "Options",
      "Warrants",
      "Convertibles",
      "Fully diluted",
      "Ownership",
      "Invested",
    ]) {
      await expect(header(matrix, column)).toBeVisible();
    }
    for (const key of ["ada", "ben", "granite"]) {
      await expect(matrix.getByText(nameOf(scenario, key))).toBeVisible();
    }
    await expect(matrix.getByText("Unallocated pool")).toBeVisible();

    const footer = matrix.locator("tfoot");
    await expect(footer.getByText("100.00%")).toBeVisible();
    await expect(footer.getByText("Total invested (all-time)")).toBeVisible();
  });

  test("Outstanding toggle hides dilutive columns and is kept in the URL", async ({
    page,
  }) => {
    await openCapTable(page);
    const controls = page.getByTestId("captable-controls");
    const matrix = page.getByTestId("captable-matrix");

    await controls.getByRole("button", { name: "Outstanding" }).click();
    await expect(page).toHaveURL(/[?&]mode=outstanding\b/);
    await expect(
      controls.getByRole("button", { name: "Outstanding" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(header(matrix, "Outstanding")).toBeVisible();
    await expect(header(matrix, "Options")).toHaveCount(0);
    await expect(matrix.getByText("Unallocated pool")).toHaveCount(0);

    await controls.getByRole("button", { name: "Fully diluted" }).click();
    await expect(page).toHaveURL(/[?&]mode=fully-diluted\b/);
    await expect(header(matrix, "Options")).toBeVisible();
  });

  test("as-of date drives the view; before incorporation it is empty", async ({
    page,
  }) => {
    const before = dayBefore(scenario.company.incorporationDate);
    await page.goto(
      `${companyPath(scenario, "captable")}?mode=fully-diluted&asOf=${before}`,
    );

    await expect(page.getByText("No equity as of this date")).toBeVisible();
    await expect(page.getByTestId("captable-matrix")).toHaveCount(0);
    await expect(page.getByLabel("As of")).toHaveValue(before);

    // Picking a later date navigates and renders the matrix again.
    await page.getByLabel("As of").fill(scenario.company.incorporationDate);
    await expect(page).toHaveURL(
      new RegExp(`[?&]asOf=${scenario.company.incorporationDate}\\b`),
    );
  });

  test("invalid query params fall back to fully diluted as of today", async ({
    page,
  }) => {
    await page.goto(
      `${companyPath(scenario, "captable")}?mode=bogus&asOf=2026-02-30`,
    );
    await expect(
      page
        .getByTestId("captable-controls")
        .getByRole("button", { name: "Fully diluted" }),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("captable-matrix")).toBeVisible();
  });

  test("share classes show authorized / issued / reserved / available with the pack status", async ({
    page,
  }) => {
    await openCapTable(page);
    const capacity = page.getByTestId("share-class-capacity");

    for (const column of [
      "Authorized",
      "Issued",
      "Reserved",
      "Available",
      "Status",
    ]) {
      await expect(header(capacity, column)).toBeVisible();
    }
    for (const shareClass of scenario.shareClasses) {
      const row = capacity
        .locator("tbody tr")
        .filter({ hasText: shareClass.name });
      await expect(row).toBeVisible();
      await expect(
        row.getByText(/Within limit|Near limit|Over limit/),
      ).toBeVisible();
    }
  });

  test("convertibles pro forma lists the SAFEs with visible assumptions", async ({
    page,
  }) => {
    await openCapTable(page);
    const section = page.getByTestId("convertibles-pro-forma");

    for (const safe of scenario.safes) {
      await expect(section.getByText(safe.publicId)).toBeVisible();
    }
    const assumptions = page.getByTestId("conversion-assumptions");
    await expect(assumptions.getByText("Conversion scenario")).toBeVisible();
    await expect(assumptions.getByText("Conversion date")).toBeVisible();
    await expect(assumptions.getByText("Accrued interest")).toBeVisible();
  });

  test("CSV export downloads the current view", async ({ page }) => {
    await openCapTable(page);

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      page.getByRole("button", { name: "Export CSV" }).click(),
    ]);

    expect(download.suggestedFilename()).toMatch(
      /^captable-fully-diluted-\d{4}-\d{2}-\d{2}\.csv$/,
    );
    const path = await download.path();
    if (!path) throw new Error("download has no local path");
    const csv = await readFile(path, "utf8");

    expect(csv).toContain("View,Fully diluted");
    expect(csv).toContain(`Currency,${scenario.company.functionalCurrency}`);
    expect(csv).toContain("Stakeholder,Relationship,");
    expect(csv).toContain(nameOf(scenario, "ada"));
    expect(csv).toContain('"Total invested (all-time, as of date)",');
    expect(csv).toContain(
      "Share class,Type,Authorized,Issued,Reserved,Available,Status",
    );
    expect(csv).toContain("Conversion assumptions");
  });
});
