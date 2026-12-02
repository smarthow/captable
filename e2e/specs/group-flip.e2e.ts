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

  test.describe("group structure card", () => {
    test.describe("group admin (member of both companies)", () => {
      test.use({ storageState: authFile(parent) });

      test("parent overview lists the 100% subsidiary and switches to it and back", async ({
        page,
      }) => {
        await openCompanyPage(page, parent, "", "Overview");
        const card = page.getByTestId("group-structure-card");
        await expect(card).toBeVisible();

        const sub = card
          .getByTestId("group-company")
          .filter({ hasText: subsidiary.company.name });
        await expect(sub).toBeVisible();
        await expect(sub.getByText("BR · BRL")).toBeVisible();
        await expect(sub.getByText("100.00%")).toBeVisible();

        await sub
          .getByRole("button", { name: subsidiary.company.name })
          .click();
        await expect(page).toHaveURL(
          new RegExp(`${companyPath(subsidiary)}/?$`),
        );

        // From the subsidiary, the group admin sees the parent and can go back
        // (also restores the parent as the most recently used company).
        const back = page
          .getByTestId("group-structure-card")
          .getByTestId("group-company")
          .filter({ hasText: parent.company.name });
        await expect(back).toBeVisible();
        await expect(back.getByText("US-DE · USD")).toBeVisible();
        await back.getByRole("button", { name: parent.company.name }).click();
        await expect(page).toHaveURL(new RegExp(`${companyPath(parent)}/?$`));
      });
    });

    test.describe("subsidiary admin (not a member of the parent)", () => {
      test.use({ storageState: authFile(subsidiary) });

      test("sees the parent only as restricted, with this company's stake", async ({
        page,
      }) => {
        await openCompanyPage(page, subsidiary, "", "Overview");
        const card = page.getByTestId("group-structure-card");
        await expect(card).toBeVisible();

        const restricted = card.getByTestId("group-company-restricted");
        await expect(restricted).toContainText("Parent company (no access)");
        // The subsidiary's locale is pt-BR: the stake is formatted as 100,00%.
        await expect(restricted).toContainText("100,00%");
        await expect(card.getByText(parent.company.name)).toHaveCount(0);
        await expect(card.getByText("US-DE")).toHaveCount(0);
      });
    });
  });
});
