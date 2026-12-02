import { expect, test } from "@playwright/test";
import { scenarios } from "../fixtures/scenarios";
import { nameOf, openCompanyPage } from "../support/pages";
import { authFile } from "../support/scenario";

test.describe("Investments — US-DE startup", () => {
  const scenario = scenarios.usStartup;
  test.use({ storageState: authFile(scenario) });

  test("lists the closed Seed round and its investment", async ({ page }) => {
    await openCompanyPage(
      page,
      scenario,
      "fundraise/investments",
      "Investments",
    );

    const rounds = page.getByTestId("rounds-table");
    const seed = rounds.locator("tbody tr").filter({ hasText: "Seed" });
    await expect(seed).toBeVisible();
    await expect(seed.getByText("Closed", { exact: true })).toBeVisible();
    await expect(seed.getByText("Series Seed Preferred")).toBeVisible();

    await page.getByRole("tab", { name: /^Investments/ }).click();
    const investments = page.getByTestId("investments-table");
    const granite = investments
      .locator("tbody tr")
      .filter({ hasText: nameOf(scenario, "granite") });
    await expect(granite).toBeVisible();
    await expect(granite.getByText("Seed", { exact: true })).toBeVisible();
    await expect(granite.getByText("1,600,000")).toBeVisible();
  });

  test("models a priced round pro forma without issuing anything", async ({
    page,
  }) => {
    await openCompanyPage(
      page,
      scenario,
      "fundraise/investments",
      "Investments",
    );
    await page.getByRole("tab", { name: "Round modeler" }).click();

    const modeler = page.getByTestId("round-modeler");
    await modeler.locator("#pre-money").fill("20000000");
    await modeler.locator("#new-money").fill("5000000");
    await modeler.getByRole("button", { name: "Model round" }).click();

    const result = page.getByTestId("pro-forma-result");
    await expect(result).toBeVisible();
    for (const label of ["Price per share", "Post-money", "New money shares"]) {
      await expect(result.getByText(label, { exact: true })).toBeVisible();
    }
    await expect(result.getByText(nameOf(scenario, "ada"))).toBeVisible();

    // Modeling never issues: the rounds list still has only the Seed round.
    await page.reload();
    await expect(page.getByRole("tab", { name: "Rounds (1)" })).toBeVisible();
  });
});

test.describe("Investments — Brazilian Ltda", () => {
  const scenario = scenarios.brLtda;
  test.use({ storageState: authFile(scenario) });

  test("saves a modeled round as a scenario in BRL", async ({ page }) => {
    await openCompanyPage(
      page,
      scenario,
      "fundraise/investments",
      "Investments",
    );
    await expect(page.getByText("Amounts in BRL.")).toBeVisible();

    await page.getByRole("tab", { name: "Round modeler" }).click();
    const modeler = page.getByTestId("round-modeler");
    await modeler.locator("#pre-money").fill("8000000");
    await modeler.locator("#new-money").fill("2000000");
    await modeler.getByRole("button", { name: "Model round" }).click();
    await expect(page.getByTestId("pro-forma-result")).toBeVisible();

    const name = `E2E scenario ${Date.now()}`;
    await page.getByLabel("Scenario name").fill(name);
    await page.getByRole("button", { name: "Save as scenario" }).click();
    await expect(
      page.getByText("Scenario saved. Nothing was issued."),
    ).toBeVisible();

    await page.getByRole("tab", { name: /^Rounds/ }).click();
    await expect(
      page
        .getByTestId("rounds-table")
        .locator("tbody tr")
        .filter({ hasText: name }),
    ).toBeVisible();
  });
});
