import { expect, test } from "@playwright/test";
import { scenarios } from "../fixtures/scenarios";
import { nameOf, openCompanyPage } from "../support/pages";
import { authFile } from "../support/scenario";

test.describe("Convertible notes — Brazilian Ltda (investimento-anjo)", () => {
  const scenario = scenarios.brLtda;
  test.use({ storageState: authFile(scenario) });

  test("lists the investimento-anjo contract and opens its terms", async ({
    page,
  }) => {
    await openCompanyPage(
      page,
      scenario,
      "fundraise/convertible-notes",
      "Convertible notes",
    );

    const note = page
      .getByRole("row")
      .filter({ hasText: "ANJO-01" })
      .filter({ hasText: nameOf(scenario, "angel") });
    await expect(note).toBeVisible();
    await expect(note.getByText("Active", { exact: true })).toBeVisible();
    // R$ 300,000.00 (or 300.000,00 if formatted in the company locale).
    await expect(note).toContainText(/300[.,]000/);

    await note.getByRole("button", { name: "ANJO-01" }).click();
    const sheet = page.getByRole("dialog");
    await expect(sheet.getByText("ANJO-01").first()).toBeVisible();
    for (const label of ["Valuation cap", "Discount", "Issued", "Maturity"]) {
      await expect(sheet.getByText(label, { exact: true })).toBeVisible();
    }
  });
});

test.describe("Convertible notes — US-DE startup (no notes)", () => {
  const scenario = scenarios.usStartup;
  test.use({ storageState: authFile(scenario) });

  test("shows the empty state with the action to record a note", async ({
    page,
  }) => {
    await page.goto(`/${scenario.publicId}/fundraise/convertible-notes`);
    await expect(page.getByText("Track your convertible notes.")).toBeVisible();
    await expect(page.getByText("Work in progress.")).toHaveCount(0);
  });
});
