import { expect, test } from "@playwright/test";
import { scenarios } from "../fixtures/scenarios";
import {
  expectTableToList,
  nameOf,
  openCompanyPage,
  stakeholderNames,
} from "../support/pages";
import { authFile } from "../support/scenario";

const scenario = scenarios.brLtda;

test.use({ storageState: authFile(scenario) });

test.describe("Scenario 2 — Brazilian Ltda with investimento-anjo", () => {
  test("overview loads for the company", async ({ page }) => {
    await openCompanyPage(page, scenario, "", "Overview");
    await expect(page.getByText(scenario.company.name).first()).toBeVisible();
  });

  test("stakeholders list partners (sócios) and the angel investor", async ({
    page,
  }) => {
    await openCompanyPage(page, scenario, "stakeholders", "Stakeholders");
    await expectTableToList(page, stakeholderNames(scenario));
  });

  test("quotas are modelled as a single class", async ({ page }) => {
    await openCompanyPage(page, scenario, "share-classes", "Share classes");
    await expectTableToList(page, ["Quotas"]);
  });

  test("quota holdings list both partners", async ({ page }) => {
    await openCompanyPage(page, scenario, "securities/shares", "Shares");
    await expectTableToList(page, [
      nameOf(scenario, "bruna"),
      nameOf(scenario, "caio"),
    ]);
  });

  test("company without SAFEs shows the empty state", async ({ page }) => {
    await page.goto(`/${scenario.publicId}/fundraise/safes`);
    await expect(
      page.getByText("Create and manage SAFE agreements."),
    ).toBeVisible();
  });
});
