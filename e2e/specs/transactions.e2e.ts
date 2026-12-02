import { expect, test } from "@playwright/test";
import { scenarios } from "../fixtures/scenarios";
import { nameOf, openCompanyPage } from "../support/pages";
import { authFile } from "../support/scenario";

test.describe("Transactions — US-DE startup ledger", () => {
  const scenario = scenarios.usStartup;
  test.use({ storageState: authFile(scenario) });

  test("lists the seeded issuances and opens a transaction", async ({
    page,
  }) => {
    await openCompanyPage(
      page,
      scenario,
      "securities/transactions",
      "Transactions",
    );
    const rows = page.getByTestId("ledger-row");
    await expect(rows.first()).toBeVisible();

    for (const certificate of ["CS-1", "CS-2", "PS-1"]) {
      await expect(rows.filter({ hasText: certificate })).toHaveCount(1);
    }
    for (const key of ["ada", "ben", "granite", "cara", "dev"]) {
      await expect(
        rows.filter({ hasText: nameOf(scenario, key) }).first(),
      ).toBeVisible();
    }
    await expect(
      rows.filter({ hasText: "2024 Equity Incentive Plan" }).first(),
    ).toBeVisible();

    await rows.filter({ hasText: "PS-1" }).click();
    const detail = page.getByTestId("transaction-detail");
    await expect(detail).toBeVisible();
    await expect(detail.getByText(nameOf(scenario, "granite"))).toBeVisible();
  });
});

test.describe("Transactions — Brazilian Ltda", () => {
  const scenario = scenarios.brLtda;
  test.use({ storageState: authFile(scenario) });

  test("records a secondary transfer of quotas in the ledger", async ({
    page,
  }) => {
    await openCompanyPage(
      page,
      scenario,
      "securities/transactions",
      "Transactions",
    );
    const transfersBefore = await page
      .getByTestId("ledger-row")
      .filter({ hasText: "Transfer" })
      .count();

    await page.getByRole("button", { name: "Record transaction" }).click();
    await page.getByRole("menuitem", { name: "Secondary transfer" }).click();

    const form = page.getByTestId("flow-form-transfer");
    await expect(form).toBeVisible();

    await form.getByLabel("Security").click();
    await page
      .getByRole("option")
      .filter({ hasText: `Q-2 · ${nameOf(scenario, "caio")}` })
      .click();
    await form.getByLabel("Transferee").click();
    await page.getByRole("option", { name: nameOf(scenario, "angel") }).click();
    await form.getByLabel("Quantity").fill("1000");
    await form.getByRole("button", { name: "Record transaction" }).click();

    await expect(form).toBeHidden();
    const transfers = page
      .getByTestId("ledger-row")
      .filter({ hasText: "Transfer" });
    await expect(transfers).toHaveCount(transfersBefore + 1);
    await expect(
      transfers.filter({ hasText: nameOf(scenario, "angel") }).first(),
    ).toBeVisible();
  });
});
