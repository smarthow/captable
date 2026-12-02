import { readFileSync, readdirSync, statSync } from "node:fs";
import path from "node:path";
import { describe, expect, test } from "vitest";
import {
  createTranslator,
  isMessageKey,
  resolveLocale,
  translateCode,
} from ".";
import { en } from "./messages/en";
import { ptBR } from "./messages/pt-BR";

describe("i18n", () => {
  test("resolves locales", () => {
    expect(resolveLocale("pt")).toBe("pt-BR");
    expect(resolveLocale("pt-PT")).toBe("pt-BR");
    expect(resolveLocale("en-GB")).toBe("en-US");
    expect(resolveLocale(undefined)).toBe("en-US");
  });

  test("translates and interpolates", () => {
    const t = createTranslator("pt-BR");
    expect(t("corporateStructure.title")).toBe("Estrutura societária");
    expect(
      t("corporateStructure.vesting.summary", {
        months: 48,
        cliff: 12,
        frequency: 1,
      }),
    ).toBe("48 meses, cliff de 12 meses, a cada 1 mês(es)");
  });

  test("keeps unknown placeholders", () => {
    const t = createTranslator("en-US");
    expect(t("corporateStructure.vesting.summary", { months: 48 })).toBe(
      "48 months, {cliff}-month cliff, every {frequency} month(s)",
    );
  });

  test("pt-BR uses the same placeholders as en", () => {
    const placeholders = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();
    for (const key of Object.keys(en) as (keyof typeof en)[]) {
      expect(placeholders(ptBR[key]), key).toEqual(placeholders(en[key]));
    }
  });

  test("translates pack codes with fallback", () => {
    const t = createTranslator("pt-BR");
    expect(
      translateCode(t, "br.tax_residence_unknown", "x", { name: "Ana" }),
    ).toBe(
      "Ana não tem residência fiscal informada e ficou fora do relatório.",
    );
    expect(translateCode(t, "zz.unknown", "fallback")).toBe("fallback");
    // Identifier params are localized through param.<name>.<value> keys.
    expect(
      translateCode(t, "br.anjo_invalid_months", "x", {
        field: "contractMonths",
        value: "NaN",
      }),
    ).toBe("Prazo do contrato deve ser um número inteiro de meses (NaN).");
  });

  test("every issue/event code emitted by the engine and packs has a message", () => {
    const codes = emittedCodes();
    expect(codes).toContain("core.negative_quantity");
    expect(codes).toContain("us-de.83b_election");
    expect(codes).toContain("br.annual_shareholders_meeting");
    const missing = [...codes].filter((c) => !isMessageKey(c));
    expect(missing).toEqual([]);
  });
});

/** Scans pack and engine sources (comments stripped) for emitted codes. */
function emittedCodes(): Set<string> {
  const lib = path.resolve(__dirname, "..");
  const walk = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const full = path.join(dir, name);
      return statSync(full).isDirectory() ? walk(full) : [full];
    });
  const files = ["jurisdictions", "captable"]
    .flatMap((dir) => walk(path.join(lib, dir)))
    .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
    .filter((f) => !f.endsWith("pack-contract.ts"));
  const codes = new Set<string>();
  for (const file of files) {
    const text = readFileSync(file, "utf8")
      .replace(/\/\*[\s\S]*?\*\//g, "")
      .replace(/^\s*\/\/.*$/gm, "");
    const prefix = /const P = "([a-z-]+)"/.exec(text)?.[1];
    for (const m of text.matchAll(/["'`]((?:core|us-de|br)\.[a-z0-9_]+)["'`]/g))
      if (m[1]) codes.add(m[1]);
    if (prefix)
      for (const m of text.matchAll(/\$\{P\}\.([a-z0-9_]+)/g))
        codes.add(`${prefix}.${m[1]}`);
    if (file.endsWith("core-validation.ts"))
      for (const m of text.matchAll(/err\(\s*"([a-z0-9_]+)"/g))
        codes.add(`core.${m[1]}`);
  }
  return codes;
}
