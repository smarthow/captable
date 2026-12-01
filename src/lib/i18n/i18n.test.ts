import { describe, expect, test } from "vitest";
import { createTranslator, resolveLocale, translateCode } from ".";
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
      "Ana não tem residência fiscal informada e foi excluído do relatório.",
    );
    expect(translateCode(t, "zz.unknown", "fallback")).toBe("fallback");
  });
});
