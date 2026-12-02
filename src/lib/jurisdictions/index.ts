/**
 * Jurisdiction pack registry. Packs are versioned code registered by code;
 * unknown or unset codes resolve to GENERIC so the platform always works.
 *
 * To add a pack (W12: US-DE, BR): implement `JurisdictionPack` in
 * `src/lib/jurisdictions/<code>/`, add it to `BUILT_IN_PACKS` below and run
 * the shared contract suite (`runPackContract`) against it.
 */
import { brPack } from "./br/pack";
import { GENERIC_JURISDICTION_CODE, genericPack } from "./generic";
import type { JurisdictionCode, JurisdictionPack } from "./types";
import { usDePack } from "./us-de/pack";

export * from "./types";
export {
  validateRoundStructure,
  validateTransactionStructure,
} from "./core-validation";
export {
  CORE_INSTRUMENT_TEMPLATES,
  GENERIC_JURISDICTION_CODE,
  STANDARD_VESTING_TEMPLATE,
  genericPack,
} from "./generic";

export { brPack } from "./br/pack";
export { usDePack } from "./us-de/pack";
export {
  buildCompanyPresetFor,
  jurisdictionPresets,
  presetFor,
} from "./presets";

const BUILT_IN_PACKS: readonly JurisdictionPack[] = [
  genericPack,
  usDePack,
  brPack,
];

const registry = new Map<JurisdictionCode, JurisdictionPack>(
  BUILT_IN_PACKS.map((p) => [p.code, p]),
);

/** Register a pack. Throws on duplicate codes to catch wiring mistakes. */
export function registerPack(pack: JurisdictionPack): void {
  if (registry.has(pack.code)) {
    throw new Error(`Jurisdiction pack already registered: ${pack.code}`);
  }
  registry.set(pack.code, pack);
}

/** Resolve a pack by code, falling back to GENERIC. */
export function getPack(
  code: JurisdictionCode | null | undefined,
): JurisdictionPack {
  return (code && registry.get(code)) || genericPack;
}

export function hasPack(code: JurisdictionCode): boolean {
  return registry.has(code);
}

export function listPacks(): JurisdictionPack[] {
  return [...registry.values()];
}

export { GENERIC_JURISDICTION_CODE as DEFAULT_JURISDICTION_CODE };
