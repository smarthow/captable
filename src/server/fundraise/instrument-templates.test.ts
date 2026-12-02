import { getPack } from "@/lib/jurisdictions";
import { describe, expect, it } from "vitest";
import { effectiveInstrumentTemplates } from "./instrument-templates";

describe("effectiveInstrumentTemplates", () => {
  const packDefaults = [...getPack("GENERIC").defaults.instrumentTemplates];

  it("uses the pack defaults when the company configured none", () => {
    expect(effectiveInstrumentTemplates(null)).toEqual(packDefaults);
    expect(
      effectiveInstrumentTemplates({
        jurisdictionCode: "GENERIC",
        instrumentTemplates: [],
      }),
    ).toEqual(packDefaults);
  });

  it("uses the company templates when configured, skipping malformed ones", () => {
    const templates = effectiveInstrumentTemplates({
      jurisdictionCode: "GENERIC",
      instrumentTemplates: [
        {
          code: "BR_MUTUO_CONVERSIVEL",
          name: "Mútuo conversível",
          kind: "CONVERTIBLE_NOTE",
          method: "CONVERTIBLE_NOTE",
          enabled: true,
        },
        {
          code: "BAD",
          name: "Bad",
          kind: "NOPE",
          method: "NOPE",
          enabled: true,
        },
      ],
    });
    expect(templates.map((t) => t.code)).toEqual(["BR_MUTUO_CONVERSIVEL"]);
  });
});
