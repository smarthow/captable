import { type Page, expect, test } from "@playwright/test";
import { type Scenario, scenarios } from "../fixtures/scenarios";
import { nameOf, openCompanyPage } from "../support/pages";
import { authFile } from "../support/scenario";

const CORE_REPORTS = [
  "Cap table summary",
  "Cap table (detailed)",
  "Securities ledger",
  "Stakeholder list",
  "Vesting schedule",
];

const reportUrl = (scenario: Scenario, reportId: string, format = "csv") =>
  `/api/reports/${scenario.publicId}/${reportId}?format=${format}`;

/** Downloads a report through the API with the page's session cookies. */
const fetchReport = async (
  page: Page,
  scenario: Scenario,
  reportId: string,
) => {
  const response = await page.request.get(reportUrl(scenario, reportId));
  expect(response.status(), await response.text()).toBe(200);
  expect(response.headers()["content-disposition"]).toMatch(/attachment/);
  return response.text();
};

test.describe("Reports — US-DE startup", () => {
  const scenario = scenarios.usStartup;
  test.use({ storageState: authFile(scenario) });

  test("lists every core report", async ({ page }) => {
    await openCompanyPage(page, scenario, "reports", "Reports");
    for (const title of CORE_REPORTS) {
      await expect(page.getByText(title, { exact: true })).toBeVisible();
    }
  });

  test("downloads a report from its card", async ({ page }) => {
    await openCompanyPage(page, scenario, "reports", "Reports");
    const card = page
      .getByText("Stakeholder list", { exact: true })
      .locator('xpath=ancestor::*[.//button[normalize-space()="Download"]][1]');

    const [download] = await Promise.all([
      page.waitForEvent("download"),
      card.getByRole("button", { name: "Download" }).click(),
    ]);
    expect(download.suggestedFilename()).toMatch(/\.(pdf|csv|xlsx)$/);
  });

  test("stakeholder list CSV contains every seeded stakeholder", async ({
    page,
  }) => {
    const csv = await fetchReport(page, scenario, "stakeholders");
    for (const holder of scenario.stakeholders) {
      expect(csv).toContain(holder.name);
    }
  });

  test("securities ledger CSV contains the seeded issuances", async ({
    page,
  }) => {
    const csv = await fetchReport(page, scenario, "securities-ledger");
    for (const key of ["ada", "ben", "granite", "cara", "pine", "harbor"]) {
      expect(csv).toContain(nameOf(scenario, key));
    }
  });
});

test.describe("Reports — Brazilian Ltda", () => {
  const scenario = scenarios.brLtda;
  test.use({ storageState: authFile(scenario) });

  test("stakeholder list CSV contains the partners and the angel", async ({
    page,
  }) => {
    const csv = await fetchReport(page, scenario, "stakeholders");
    for (const holder of scenario.stakeholders) {
      expect(csv).toContain(holder.name);
    }
  });
});

test.describe("Reports — tenant isolation", () => {
  test.use({ storageState: authFile(scenarios.groupSubsidiary) });

  test("a subsidiary admin cannot download the parent's reports", async ({
    page,
  }) => {
    const response = await page.request.get(
      reportUrl(scenarios.groupParent, "stakeholders"),
    );
    expect([403, 404]).toContain(response.status());
    expect(await response.text()).not.toContain(
      nameOf(scenarios.groupParent, "hugo"),
    );
  });
});
