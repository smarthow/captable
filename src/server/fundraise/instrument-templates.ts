import type { InstrumentTemplate } from "@/lib/captable";
import { instrumentTemplateSchema } from "@/lib/company-settings";
import { getPack } from "@/lib/jurisdictions";
import type { TPrismaOrTransaction } from "@/server/db";

/**
 * The company's instrument templates. Per the contract, an empty (or missing)
 * `CompanySettings.instrumentTemplates` means "use the jurisdiction pack's
 * defaults". Malformed entries are skipped.
 */
export function effectiveInstrumentTemplates(
  settings: { jurisdictionCode: string; instrumentTemplates: unknown } | null,
): InstrumentTemplate[] {
  const configured = Array.isArray(settings?.instrumentTemplates)
    ? settings.instrumentTemplates.flatMap((raw) => {
        const res = instrumentTemplateSchema.safeParse(raw);
        return res.success ? [res.data] : [];
      })
    : [];
  if (configured.length) return configured;
  return [...getPack(settings?.jurisdictionCode).defaults.instrumentTemplates];
}

export async function loadInstrumentTemplates(
  db: TPrismaOrTransaction,
  companyId: string,
): Promise<InstrumentTemplate[]> {
  const settings = await db.companySettings.findUnique({
    where: { companyId },
    select: { jurisdictionCode: true, instrumentTemplates: true },
  });
  return effectiveInstrumentTemplates(settings);
}
