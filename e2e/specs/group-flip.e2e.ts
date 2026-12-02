import { expect, test } from "@playwright/test";
import { scenarios } from "../fixtures/scenarios";
import {
  expectTableToList,
  nameOf,
  openCompanyPage,
  stakeholderNames,
} from "../support/pages";
import { authFile, companyPath } from "../support/scenario";

const parent = scenarios.groupParent;
const subsidiary = scenarios.groupSubsidiary;

test.describe("Scenario 3 — US-DE parent with 100% BR Ltda subsidiary", () => {
  test.describe("parent (US-DE, 10,000,000 authorized at $0.00001 par)", () => {
    test.use({ storageState: authFile(parent) });

    test("stakeholders list the founders", async ({ page }) => {
      await openCompanyPage(page, parent, "stakeholders", "Stakeholders");
      await expectTableToList(page, stakeholderNames(parent));
    });

    test("single common class with 10,000,000 authorized shares", async ({
      page,
    }) => {
      await openCompanyPage(page, parent, "share-classes", "Share classes");
      await expectTableToList(page, ["Common Stock"]);
      const row = page.getByRole("row", { name: /Common Stock/ });
      await expect(row.getByText("10,000,000", { exact: true })).toBeVisible();
    });

    test("founder shares are listed", async ({ page }) => {
      await openCompanyPage(page, parent, "securities/shares", "Shares");
      await expectTableToList(page, [
        nameOf(parent, "hugo"),
        nameOf(parent, "lia"),
      ]);
    });
  });

  test.describe("subsidiary (BR Ltda, BRL functional currency)", () => {
    test.use({ storageState: authFile(subsidiary) });

    test("the parent company is the sole quota holder", async ({ page }) => {
      await openCompanyPage(page, subsidiary, "securities/shares", "Shares");
      await expectTableToList(page, [nameOf(subsidiary, "parent")]);
    });

    test("subsidiary admin cannot open the parent's dashboard", async ({
      page,
    }) => {
      await page.goto(companyPath(parent, "stakeholders"));
      await expect(page).toHaveURL(
        new RegExp(`${companyPath(subsidiary)}(/.*)?$`),
      );
      await expect(page.getByText(nameOf(parent, "hugo"))).toHaveCount(0);
    });
  });
});
