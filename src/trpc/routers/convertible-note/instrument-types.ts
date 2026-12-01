import type { InstrumentKind, InstrumentTemplate } from "@/lib/captable";

/**
 * Instrument kinds recorded on the Convertible notes page: debt-like
 * instruments that accrue interest and mature. SAFE kinds live on the SAFEs
 * page.
 */
export const NOTE_INSTRUMENT_KINDS = [
  "CONVERTIBLE_NOTE",
  "KISS",
  "BR_MUTUO",
  "BR_INVESTIMENTO_ANJO",
] as const satisfies readonly InstrumentKind[];
export type NoteInstrumentKind = (typeof NOTE_INSTRUMENT_KINDS)[number];

export type ConvertibleNoteTemplateOption = Omit<
  InstrumentTemplate,
  "kind" | "enabled"
> & { kind: NoteInstrumentKind };

const isNoteKind = (kind: string): kind is NoteInstrumentKind =>
  (NOTE_INSTRUMENT_KINDS as readonly string[]).includes(kind);

/** Enabled convertible-note templates, in configured order. */
export function convertibleNoteTemplates(
  templates: readonly InstrumentTemplate[],
): ConvertibleNoteTemplateOption[] {
  return templates.flatMap(({ enabled, kind, ...rest }) =>
    enabled && isNoteKind(kind) ? [{ ...rest, kind }] : [],
  );
}

export function findNoteTemplate(
  options: readonly ConvertibleNoteTemplateOption[],
  key: string,
): ConvertibleNoteTemplateOption | null {
  return options.find((o) => o.key === key) ?? null;
}
