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
        { key: "mutuo", kind: "BR_MUTUO", label: "Mútuo", enabled: true },
        { key: "bad", kind: "NOT_A_KIND", label: "Bad", enabled: true },
      ],
    });
    expect(templates.map((t) => t.key)).toEqual(["mutuo"]);
  });
});
