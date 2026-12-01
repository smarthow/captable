import type { InstrumentTemplate } from "@/lib/captable";

/**
 * A template offered on the Convertible notes page: any enabled template whose
 * ledger kind is CONVERTIBLE_NOTE (e.g. CONVERTIBLE_NOTE, KISS,
 * BR_MUTUO_CONVERSIVEL, BR_INVESTIMENTO_ANJO). SAFE templates live on the
 * SAFEs page.
 */
export type ConvertibleNoteTemplateOption = Omit<
  InstrumentTemplate,
  "kind" | "enabled"
>;

/** Enabled convertible-note templates, in configured order. */
export function convertibleNoteTemplates(
  templates: readonly InstrumentTemplate[],
): ConvertibleNoteTemplateOption[] {
  return templates.flatMap(({ enabled, kind, ...rest }) =>
    enabled && kind === "CONVERTIBLE_NOTE" ? [rest] : [],
  );
}

export function findNoteTemplate(
  options: readonly ConvertibleNoteTemplateOption[],
  code: string,
): ConvertibleNoteTemplateOption | null {
  return options.find((o) => o.code === code) ?? null;
}
