import { type MessageKey, en } from "./messages/en";
import { ptBR } from "./messages/pt-BR";

export type { MessageKey };

export const SUPPORTED_LOCALES = ["en-US", "pt-BR"] as const;
export type SupportedLocale = (typeof SUPPORTED_LOCALES)[number];

const catalogs: Record<SupportedLocale, Record<MessageKey, string>> = {
  "en-US": en,
  "pt-BR": ptBR,
};

/** Maps any BCP 47 tag (e.g. "pt", "pt-PT", "en-GB") to a supported locale. */
export function resolveLocale(
  locale: string | null | undefined,
): SupportedLocale {
  const lang = (locale ?? "").toLowerCase().split(/[-_]/)[0];
  return lang === "pt" ? "pt-BR" : "en-US";
}

export function isMessageKey(key: string): key is MessageKey {
  return Object.prototype.hasOwnProperty.call(en, key);
}

export type Translate = (
  key: MessageKey,
  params?: Record<string, string | number>,
) => string;

function interpolate(
  template: string,
  params: Record<string, string | number> = {},
): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    name in params ? String(params[name]) : match,
  );
}

export function createTranslator(locale: string | null | undefined): Translate {
  const messages = catalogs[resolveLocale(locale)];
  return (key, params) => interpolate(messages[key] ?? en[key], params);
}

/**
 * Translates a pack validation issue or compliance event by its code, falling
 * back to the English message the pack produced.
 */
export function translateCode(
  t: Translate,
  code: string,
  fallback: string,
  params?: Record<string, string>,
): string {
  if (!isMessageKey(code)) return fallback;
  // Param values that are identifiers (e.g. field: "contractMonths") are
  // translated through `param.<name>.<value>` keys when one exists.
  const localized = params
    ? Object.fromEntries(
        Object.entries(params).map(([name, value]) => {
          const key = `param.${name}.${value}`;
          return [name, isMessageKey(key) ? t(key) : value];
        }),
      )
    : undefined;
  return t(code, localized);
}
