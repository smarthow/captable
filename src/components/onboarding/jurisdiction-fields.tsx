"use client";

import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  type OnboardingJurisdictionState,
  currencyInvalid,
  initialOnboardingJurisdiction,
  missingAuthorized,
  selectEntityType,
  selectJurisdiction,
  setAuthorizedShares,
} from "@/lib/corporate-structure/onboarding-form";
import {
  type MessageKey,
  SUPPORTED_LOCALES,
  type SupportedLocale,
  createTranslator,
  isMessageKey,
} from "@/lib/i18n";
import { api } from "@/trpc/react";
import { useEffect, useMemo } from "react";

interface Props {
  value: OnboardingJurisdictionState | null;
  onChange: (value: OnboardingJurisdictionState) => void;
  /** Show validation hints (after a submit attempt). */
  showErrors?: boolean;
}

/**
 * Onboarding step: jurisdiction + entity type pre-configure share classes,
 * instrument templates and vesting (market default 48/12). Labels follow the
 * locale chosen for the company.
 */
export function JurisdictionFields({ value, onChange, showErrors }: Props) {
  const catalogQuery = api.companySettings.catalog.useQuery();
  const catalog = catalogQuery.data ?? [];

  useEffect(() => {
    if (!value && catalogQuery.data?.length) {
      const initial = initialOnboardingJurisdiction(
        catalogQuery.data,
        "GENERIC",
      );
      if (initial) onChange(initial);
    }
  }, [value, catalogQuery.data, onChange]);

  const presetQuery = api.companySettings.preset.useQuery(
    {
      jurisdictionCode: value?.jurisdictionCode ?? "",
      entityType: value?.entityType ?? "",
    },
    { enabled: !!value },
  );

  const t = useMemo(() => createTranslator(value?.locale), [value?.locale]);
  const label = (key: string, fallback: string) =>
    isMessageKey(key) ? t(key as MessageKey) : fallback;

  if (!value) {
    // The form keeps submit disabled until a jurisdiction is chosen.
    return (
      <p
        className="text-sm text-muted-foreground"
        data-testid="jurisdiction-status"
      >
        {catalogQuery.isError
          ? t("onboarding.jurisdiction.loadError")
          : t("onboarding.jurisdiction.loading")}
      </p>
    );
  }

  const jurisdiction = catalog.find((j) => j.code === value.jurisdictionCode);
  const entity = jurisdiction?.entityTypes.find(
    (e) => e.code === value.entityType,
  );
  const missing = new Set(missingAuthorized(value));
  const preset = presetQuery.data;

  return (
    <div className="space-y-4 rounded-md border p-4">
      <div>
        <h3 className="font-medium">{t("onboarding.jurisdiction.title")}</h3>
        <p className="text-sm text-muted-foreground">
          {t("onboarding.jurisdiction.description")}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="space-y-2">
          <Label htmlFor="onb-jurisdiction">
            {t("corporateStructure.jurisdiction.label")}
          </Label>
          <Select
            value={value.jurisdictionCode}
            onValueChange={(code) =>
              onChange(selectJurisdiction(value, catalog, code))
            }
          >
            <SelectTrigger id="onb-jurisdiction">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {catalog.map((j) => (
                <SelectItem key={j.code} value={j.code}>
                  {label(`jurisdiction.${j.code}`, j.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="onb-entity">
            {t("corporateStructure.entityType.label")}
          </Label>
          <Select
            value={value.entityType}
            onValueChange={(code) =>
              onChange(selectEntityType(value, catalog, code))
            }
          >
            <SelectTrigger id="onb-entity">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {(jurisdiction?.entityTypes ?? []).map((e) => (
                <SelectItem key={e.code} value={e.code}>
                  {label(`entityType.${e.code}`, e.label)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="onb-currency">
            {t("corporateStructure.currency.label")}
          </Label>
          <Input
            id="onb-currency"
            maxLength={3}
            aria-invalid={currencyInvalid(value)}
            value={value.functionalCurrency}
            onChange={(e) =>
              onChange({
                ...value,
                functionalCurrency: e.target.value.toUpperCase(),
              })
            }
          />
          {currencyInvalid(value) ? (
            <p className="text-sm text-destructive">
              {t("corporateStructure.currency.invalid")}
            </p>
          ) : null}
        </div>
        <div className="space-y-2">
          <Label htmlFor="onb-locale">
            {t("corporateStructure.locale.label")}
          </Label>
          <Select
            value={value.locale}
            onValueChange={(locale) =>
              onChange({ ...value, locale: locale as SupportedLocale })
            }
          >
            <SelectTrigger id="onb-locale">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {SUPPORTED_LOCALES.map((l) => (
                <SelectItem key={l} value={l}>
                  {t(`locale.${l}`)}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
      </div>

      {(entity?.defaultShareClasses ?? []).map((c, i) => (
        <div key={c.name} className="space-y-2">
          <Label htmlFor={`onb-authorized-${i}`}>
            {t("onboarding.authorized.label", {
              unit: t(`equityUnit.${entity?.equityUnit ?? "SHARE"}`),
              className: c.name,
            })}
          </Label>
          <Input
            id={`onb-authorized-${i}`}
            inputMode="numeric"
            value={value.authorizedShares[i] ?? ""}
            onChange={(e) =>
              onChange(setAuthorizedShares(value, i, e.target.value))
            }
          />
          {showErrors && missing.has(i) ? (
            <p className="text-sm text-destructive">
              {t("onboarding.authorized.required")}
            </p>
          ) : null}
        </div>
      ))}

      {preset ? (
        <dl className="grid grid-cols-1 gap-2 text-sm sm:grid-cols-3">
          <div>
            <dt className="font-medium">
              {t("onboarding.preset.shareClasses")}
            </dt>
            <dd className="text-muted-foreground">
              {preset.shareClasses.map((c) => c.name).join(", ")}
            </dd>
          </div>
          <div>
            <dt className="font-medium">
              {t("onboarding.preset.instruments")}
            </dt>
            <dd className="text-muted-foreground">
              {preset.settings.instrumentTemplates
                .filter((tpl) => tpl.enabled)
                .map((tpl) => tpl.name)
                .join(", ") || "—"}
            </dd>
          </div>
          <div>
            <dt className="font-medium">{t("onboarding.preset.vesting")}</dt>
            <dd className="text-muted-foreground">
              {preset.settings.vestingTemplates[0]
                ? t("corporateStructure.vesting.summary", {
                    months: preset.settings.vestingTemplates[0].vestingMonths,
                    cliff: preset.settings.vestingTemplates[0].cliffMonths,
                    frequency:
                      preset.settings.vestingTemplates[0].frequencyMonths,
                  })
                : "—"}
            </dd>
          </div>
        </dl>
      ) : null}
    </div>
  );
}
