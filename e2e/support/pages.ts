import { type Page, expect } from "@playwright/test";
import type { Scenario } from "../fixtures/scenarios";
import { companyPath } from "./scenario";

/**
 * Opens a dashboard page of the scenario company and waits for its heading.
 */
export const openCompanyPage = async (
  page: Page,
  scenario: Scenario,
  sub: string,
  heading: string,
) => {
  await page.goto(companyPath(scenario, sub));
  await expect(page).toHaveURL(new RegExp(`${companyPath(scenario, sub)}$`));
  await expect(
    page.getByRole("heading", { name: heading, exact: true }).first(),
  ).toBeVisible();
};

/** Asserts that every given text is rendered inside the page's main table. */
export const expectTableToList = async (page: Page, texts: string[]) => {
  const table = page.getByRole("table").first();
  await expect(table).toBeVisible();
  for (const text of texts) {
    await expect(table.getByText(text, { exact: true }).first()).toBeVisible();
  }
};

export const stakeholderNames = (scenario: Scenario, keys?: string[]) =>
  scenario.stakeholders
    .filter((h) => !keys || keys.includes(h.key))
    .map((h) => h.name);

export const nameOf = (scenario: Scenario, key: string) => {
  const holder = scenario.stakeholders.find((h) => h.key === key);
  if (!holder) throw new Error(`Unknown stakeholder ${key}`);
  return holder.name;
};

/** Asserts an overview stat card (e.g. "Stakeholders") shows `value`. */
export const expectOverviewStat = async (
  page: Page,
  title: string,
  value: string,
) => {
  await expect(
    page
      .locator("div", { hasText: new RegExp(`^${title}\\s*${value}$`) })
      .first(),
  ).toBeVisible();
};
