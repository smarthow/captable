/**
 * BR (Brazil) jurisdiction rules. These are pure functions; the
 * `JurisdictionPack` adapter wires them to the cap table engine context.
 */
export * from "./catalog";
export * from "./compliance";
export * from "./position-report";
export * from "./validations";

export const BR_CODE = "BR" as const;
