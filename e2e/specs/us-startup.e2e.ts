import { expect, test } from "@playwright/test";
import { scenarios } from "../fixtures/scenarios";
import {
  expectOverviewStat,
  expectTableToList,
  nameOf,
  openCompanyPage,
  stakeholderNames,
} from "../support/pages";
import { authFile } from "../support/scenario";

const scenario = scenarios.usStartup;

test.use({ storageState: authFile(scenario) });

test.describe("Scenario 1 — US-DE startup (founders, pool, SAFEs, seed)", () => {
  test("overview shows the seeded stakeholder count", async ({ page }) => {
    await openCompanyPage(page, scenario, "", "Overview");
    await expectOverviewStat(
      page,
      "Stakeholders",
      String(scenario.stakeholders.length),
    );
  });

  test("overview amount raised = Seed cash + SAFE principal", async ({
    page,
  }) => {
    await openCompanyPage(page, scenario, "", "Overview");
    // $2,000,000 Seed round + $500,000 + $750,000 post-money SAFEs.
    await expect(
      page
        .locator("div", { hasText: /^Amount raised\s*\$3,250,000\.00/ })
        .first(),
    ).toBeVisible();
    await expect(page.getByTestId("stat-detail")).toHaveText(
      "Equity $2,000,000.00 · Convertibles $1,250,000.00",
    );
  });

  test("stakeholders list founders, employees and investors", async ({
    page,
  }) => {
    await openCompanyPage(page, scenario, "stakeholders", "Stakeholders");
    await expectTableToList(page, stakeholderNames(scenario));
  });

  test("share classes list common and series seed preferred", async ({
    page,
  }) => {
    await openCompanyPage(page, scenario, "share-classes", "Share classes");
    await expectTableToList(
      page,
      scenario.shareClasses.map((c) => c.name),
    );
  });

  test("equity plans list the option pool", async ({ page }) => {
    await openCompanyPage(page, scenario, "equity-plans", "Equity plans");
    await expectTableToList(
      page,
      scenario.equityPlans.map((p) => p.name),
    );
  });

  test("shares list founder and seed-round holders", async ({ page }) => {
    await openCompanyPage(page, scenario, "securities/shares", "Shares");
    await expectTableToList(page, [
      nameOf(scenario, "ada"),
      nameOf(scenario, "ben"),
      nameOf(scenario, "granite"),
    ]);
  });

  test("options list the employee grants", async ({ page }) => {
    await openCompanyPage(page, scenario, "securities/options", "Options");
    await expectTableToList(page, [
      nameOf(scenario, "cara"),
      nameOf(scenario, "dev"),
    ]);
  });

  test("SAFEs list both post-money SAFEs", async ({ page }) => {
    await openCompanyPage(page, scenario, "fundraise/safes", "SAFEs");
    await expectTableToList(page, [
      nameOf(scenario, "pine"),
      nameOf(scenario, "harbor"),
    ]);
  });
});
