import { test } from "@playwright/test";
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
