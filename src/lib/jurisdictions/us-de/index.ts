/**
 * US-DE (Delaware) jurisdiction rules. These are pure functions; the
 * `JurisdictionPack` adapter wires them to the cap table engine context.
 */
export * from "./catalog";
export * from "./compliance";
export * from "./franchise-tax";
export * from "./validations";

export const US_DE_CODE = "US-DE" as const;
