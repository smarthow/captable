import { describe, expect, test } from "vitest";
import { brPack } from "./br/pack";
import { genericPack } from "./generic";
import {
  buildCompanyPresetFor,
  jurisdictionPresets,
  presetFor,
} from "./presets";
import { usDePack } from "./us-de/pack";

const packs = [genericPack, usDePack, brPack];

describe("onboarding presets agree with pack defaults", () => {
  test.each(packs.map((p) => [p.code, p] as const))(
    "%s: default entity type preset equals pack.defaults",
    (_code, pack) => {
      const preset = buildCompanyPresetFor(pack.code, pack.defaults.entityType);
      expect(preset.settings.functionalCurrency).toBe(
        pack.defaults.functionalCurrency,
      );
      expect(preset.settings.locale).toBe(pack.defaults.locale);
      expect(preset.settings.instrumentTemplates).toEqual(
        pack.defaults.instrumentTemplates,
      );
      expect(preset.settings.vestingTemplates).toEqual(
        pack.defaults.vestingTemplates,
      );
    },
  );

  test("presets offer exactly the pack's entity types", () => {
    for (const pack of packs) {
      expect(presetFor(pack.code).entityTypes.map((e) => e.code)).toEqual(
        pack.entityTypes.map((e) => e.code),
      );
    }
    expect(jurisdictionPresets.map((p) => p.code)).toEqual(
      packs.map((p) => p.code),
    );
  });

  test("US-DE LLC enables only the convertible note", () => {
    const llc = buildCompanyPresetFor("US-DE", "LLC");
    expect(
      llc.settings.instrumentTemplates
        .filter((t) => t.enabled)
        .map((t) => t.code),
    ).toEqual(["CONVERTIBLE_NOTE"]);
  });

  test("unknown jurisdictions fall back to GENERIC", () => {
    expect(presetFor("XX").code).toBe("GENERIC");
  });
});
