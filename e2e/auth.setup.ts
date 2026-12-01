import { expect, test as setup } from "@playwright/test";
import { allScenarios } from "./fixtures/scenarios";
import { e2ePassword } from "./seed/index";
import { authFile, companyPath } from "./support/scenario";

for (const scenario of allScenarios) {
  setup(`authenticate ${scenario.key}`, async ({ page }) => {
    await page.goto("/login");
    await page.getByPlaceholder("work@email.com").fill(scenario.admin.email);
    await page.getByPlaceholder("*******").fill(e2ePassword());
    await page.getByRole("button", { name: "Login with Email" }).click();

    await page.waitForURL(`**${companyPath(scenario)}`);
    await expect(
      page.getByRole("heading", { name: "Overview", exact: true }),
    ).toBeVisible();

    await page.context().storageState({ path: authFile(scenario) });
  });
}
