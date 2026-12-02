import path from "node:path";
import type { Scenario } from "../fixtures/scenarios";

export const authFile = (scenario: Pick<Scenario, "key">) =>
  path.resolve(process.cwd(), "e2e", ".auth", `${scenario.key}.json`);

/** Dashboard URL for a scenario company, e.g. `/e2e-us-startup/stakeholders`. */
export const companyPath = (scenario: Pick<Scenario, "publicId">, sub = "") =>
  `/${scenario.publicId}${sub ? `/${sub.replace(/^\//, "")}` : ""}`;
