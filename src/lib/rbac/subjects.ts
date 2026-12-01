export const SUBJECTS = [
  "billing",
  "members",
  "stakeholder",
  "roles",
  "audits",
  "documents",
  "company",
  "developer",
  "bank-accounts",
  // Cap table domain
  "securities", // shares, options, SAFEs, convertible notes, warrants
  "captable", // cap table views, as-of snapshots, pro-forma
  "fundraise", // funding rounds, investments, scenarios
  "transactions", // securities ledger (SecurityTransaction)
  "reports", // core + jurisdiction-pack reports
  "company-settings", // jurisdiction, currency, locale, modules, templates
] as const;
export type TSubjects = (typeof SUBJECTS)[number];
