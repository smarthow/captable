"use client";

import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Separator } from "@/components/ui/separator";
import { Switch } from "@/components/ui/switch";
import { MODULES } from "@/lib/company-settings";
import {
  type CorporateStructureFormState,
  addVestingTemplate,
  changeEntityType,
  changeJurisdiction,
  formIssues,
  hasFormIssues,
  removeVestingTemplate,
  setVestingMonths,
  toFormState,
  toUpdateInput,
  toggleInstrument,
  toggleModule,
  updateVestingTemplate,
  vestingTemplateIssues,
} from "@/lib/corporate-structure/form";
import {
  type MessageKey,
  SUPPORTED_LOCALES,
  createTranslator,
  isMessageKey,
} from "@/lib/i18n";
import { api } from "@/trpc/react";
import type { RouterOutputs } from "@/trpc/shared";
import { useRouter } from "next/navigation";
import { type ReactNode, useMemo, useState } from "react";
import { toast } from "sonner";

type Data = RouterOutputs["companySettings"]["get"];

const ACCELERATIONS = ["NONE", "SINGLE_TRIGGER", "DOUBLE_TRIGGER"] as const;
const NO_PARENT = "__none__";

function Section(props: {
  title: string;
  description?: string;
  children: ReactNode;
}) {
  return (
    <section className="space-y-4">
      <div>
        <h3 className="font-medium">{props.title}</h3>
        {props.description ? (
          <p className="text-sm text-muted-foreground">{props.description}</p>
        ) : null}
      </div>
      {props.children}
    </section>
  );
}

export function CorporateStructureForm({ data }: { data: Data }) {
  const router = useRouter();
  const [state, setState] = useState<CorporateStructureFormState>(() =>
    toFormState(data),
  );
  // Screen language follows the saved company locale.
  const t = useMemo(
    () => createTranslator(data.settings.locale),
    [data.settings.locale],
  );
  const label = (key: string, fallback: string) =>
    isMessageKey(key) ? t(key as MessageKey) : fallback;

  const readOnly = !data.canUpdate;
  const jurisdiction = data.catalog.find(
    (j) => j.code === state.jurisdictionCode,
  );
  const jurisdictionChanged =
    state.jurisdictionCode !== data.settings.jurisdictionCode ||
    state.entityType !== data.settings.entityType;

  const mutation = api.companySettings.update.useMutation({
    onSuccess: () => {
      toast.success(t("corporateStructure.saved"));
      router.refresh();
    },
    onError: (error) => {
      // Typed errors arrive as i18n keys; zod / unexpected errors get a
      // generic localized message instead of raw JSON.
      // Typed errors arrive as i18n keys; anything else (zod, unexpected)
      // gets the generic localized message, never raw server text.
      const key = error.message;
      toast.error(
        isMessageKey(key) ? t(key) : t("corporateStructure.saveError"),
      );
    },
  });

  // Jurisdiction, entity type and currency need a migration once the
  // company has securities (enforced by the server too).
  const locked = data.locked;
  const issues = formIssues(state);
  const candidateIds = new Set(data.group.parentCandidates.map((c) => c.id));
  // The current parent may be a company the viewer can't choose: show it
  // read-only; saving with it unchanged keeps working.
  const parentLocked =
    !!data.group.parentCompanyId &&
    state.parentCompanyId === data.group.parentCompanyId &&
    !candidateIds.has(data.group.parentCompanyId);

  const onSubmit = (event: React.FormEvent) => {
    event.preventDefault();
    if (readOnly || hasFormIssues(state)) return;
    mutation.mutate(toUpdateInput(state));
  };

  return (
    <form onSubmit={onSubmit} className="space-y-8">
      <div>
        <h2 className="text-lg font-semibold">
          {t("corporateStructure.title")}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("corporateStructure.description")}
        </p>
      </div>

      {readOnly ? (
        <Alert>
          <AlertDescription>
            {t("corporateStructure.readOnly")}
          </AlertDescription>
        </Alert>
      ) : null}

      <fieldset disabled={readOnly} className="space-y-8">
        <Section
          title={t("corporateStructure.jurisdiction.title")}
          description={t("corporateStructure.jurisdiction.description")}
        >
          {locked ? (
            <Alert>
              <AlertDescription>
                {t("corporateStructure.lockedNotice")}
              </AlertDescription>
            </Alert>
          ) : null}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="jurisdiction">
                {t("corporateStructure.jurisdiction.label")}
              </Label>
              <Select
                value={state.jurisdictionCode}
                onValueChange={(code) =>
                  setState((s) => changeJurisdiction(s, data.catalog, code))
                }
                disabled={readOnly || locked}
              >
                <SelectTrigger id="jurisdiction">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {data.catalog.map((j) => (
                    <SelectItem key={j.code} value={j.code}>
                      {label(`jurisdiction.${j.code}`, j.label)}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-2">
              <Label htmlFor="entityType">
                {t("corporateStructure.entityType.label")}
              </Label>
              <Select
                value={state.entityType}
                onValueChange={(entityType) =>
                  setState((s) => changeEntityType(s, data.catalog, entityType))
                }
                disabled={readOnly || locked}
              >
                <SelectTrigger id="entityType">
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
          </div>
          {jurisdictionChanged ? (
            <Alert>
              <AlertDescription>
                {t("corporateStructure.jurisdiction.changeWarning")}
              </AlertDescription>
            </Alert>
          ) : null}
          <div className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="currency">
                {t("corporateStructure.currency.label")}
              </Label>
              <Input
                id="currency"
                maxLength={3}
                disabled={locked}
                aria-invalid={!!issues.currency}
                value={state.functionalCurrency}
                onChange={(e) =>
                  setState((s) => ({
                    ...s,
                    functionalCurrency: e.target.value.toUpperCase(),
                  }))
                }
              />
              {issues.currency ? (
                <p className="text-xs text-destructive">{t(issues.currency)}</p>
              ) : (
                <p className="text-xs text-muted-foreground">
                  {t("corporateStructure.currency.help")}
                </p>
              )}
            </div>
            <div className="space-y-2">
              <Label htmlFor="locale">
                {t("corporateStructure.locale.label")}
              </Label>
              <Select
                value={state.locale}
                onValueChange={(locale) => setState((s) => ({ ...s, locale }))}
                disabled={readOnly}
              >
                <SelectTrigger id="locale">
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
        </Section>

        <Separator />

        <Section
          title={t("corporateStructure.modules.title")}
          description={t("corporateStructure.modules.description")}
        >
          <div className="grid gap-3 md:grid-cols-2">
            {MODULES.map((m) => (
              <div key={m} className="flex items-center justify-between">
                <Label htmlFor={`module-${m}`}>{t(`module.${m}`)}</Label>
                <Switch
                  id={`module-${m}`}
                  checked={state.enabledModules.includes(m)}
                  onCheckedChange={(on) =>
                    setState((s) => toggleModule(s, m, on))
                  }
                  disabled={readOnly}
                />
              </div>
            ))}
          </div>
        </Section>

        <Separator />

        <Section
          title={t("corporateStructure.instruments.title")}
          description={t("corporateStructure.instruments.description")}
        >
          <div className="space-y-3">
            {state.instrumentTemplates.map((tpl) => (
              <div key={tpl.code} className="flex items-center justify-between">
                <Label htmlFor={`instrument-${tpl.code}`}>{tpl.name}</Label>
                <Switch
                  id={`instrument-${tpl.code}`}
                  checked={tpl.enabled}
                  onCheckedChange={(on) =>
                    setState((s) => toggleInstrument(s, tpl.code, on))
                  }
                  disabled={readOnly}
                />
              </div>
            ))}
          </div>
        </Section>

        <Separator />

        <Section
          title={t("corporateStructure.vesting.title")}
          description={t("corporateStructure.vesting.description")}
        >
          <div className="space-y-4">
            {state.vestingTemplates.map((v) => {
              const issues = vestingTemplateIssues(v);
              return (
                <div key={v.id} className="space-y-3 rounded-md border p-4">
                  <div className="grid gap-3 md:grid-cols-5">
                    <div className="space-y-1 md:col-span-2">
                      <Label htmlFor={`v-${v.id}-name`}>
                        {t("corporateStructure.vesting.name")}
                      </Label>
                      <Input
                        id={`v-${v.id}-name`}
                        value={v.name}
                        onChange={(e) =>
                          setState((s) =>
                            updateVestingTemplate(s, v.id, {
                              name: e.target.value,
                            }),
                          )
                        }
                      />
                    </div>
                    {(
                      [
                        ["vestingMonths", "corporateStructure.vesting.months"],
                        ["cliffMonths", "corporateStructure.vesting.cliff"],
                        [
                          "frequencyMonths",
                          "corporateStructure.vesting.frequency",
                        ],
                      ] as const
                    ).map(([field, key]) => (
                      <div key={field} className="space-y-1">
                        <Label htmlFor={`v-${v.id}-${field}`}>{t(key)}</Label>
                        <Input
                          id={`v-${v.id}-${field}`}
                          type="number"
                          min={0}
                          inputMode="numeric"
                          value={v[field]}
                          onChange={(e) =>
                            setState((s) =>
                              setVestingMonths(s, v.id, field, e.target.value),
                            )
                          }
                        />
                      </div>
                    ))}
                  </div>
                  <div className="flex flex-wrap items-end justify-between gap-3">
                    <div className="w-56 space-y-1">
                      <Label htmlFor={`v-${v.id}-acceleration`}>
                        {t("corporateStructure.vesting.acceleration")}
                      </Label>
                      <Select
                        value={v.acceleration ?? "NONE"}
                        onValueChange={(acceleration) =>
                          setState((s) =>
                            updateVestingTemplate(s, v.id, {
                              acceleration:
                                acceleration as (typeof ACCELERATIONS)[number],
                            }),
                          )
                        }
                        disabled={readOnly}
                      >
                        <SelectTrigger id={`v-${v.id}-acceleration`}>
                          <SelectValue />
                        </SelectTrigger>
                        <SelectContent>
                          {ACCELERATIONS.map((a) => (
                            <SelectItem key={a} value={a}>
                              {t(`acceleration.${a}`)}
                            </SelectItem>
                          ))}
                        </SelectContent>
                      </Select>
                    </div>
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={readOnly || state.vestingTemplates.length <= 1}
                      onClick={() =>
                        setState((s) => removeVestingTemplate(s, v.id))
                      }
                    >
                      {t("common.remove")}
                    </Button>
                  </div>
                  {issues.length > 0 ? (
                    <ul className="text-sm text-destructive">
                      {issues.map((key) => (
                        <li key={key}>{t(key)}</li>
                      ))}
                    </ul>
                  ) : (
                    <p className="text-xs text-muted-foreground">
                      {t("corporateStructure.vesting.summary", {
                        months: v.vestingMonths,
                        cliff: v.cliffMonths,
                        frequency: v.frequencyMonths,
                      })}
                    </p>
                  )}
                </div>
              );
            })}
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() =>
                setState((s) =>
                  addVestingTemplate(
                    s,
                    t("corporateStructure.vesting.newName"),
                  ),
                )
              }
            >
              {t("corporateStructure.vesting.add")}
            </Button>
          </div>
        </Section>

        <Separator />

        <Section
          title={t("corporateStructure.group.title")}
          description={t("corporateStructure.group.description")}
        >
          {data.group.parentCandidates.length === 0 &&
          !state.parentCompanyId ? (
            <p className="text-sm text-muted-foreground">
              {t("corporateStructure.group.noCandidates")}
            </p>
          ) : (
            <div className="grid gap-4 md:grid-cols-2">
              <div className="space-y-2">
                <Label htmlFor="parent">
                  {t("corporateStructure.group.parent")}
                </Label>
                {parentLocked ? (
                  <div className="space-y-1" data-testid="parent-read-only">
                    <p className="text-sm font-medium">
                      {data.group.parent?.name ??
                        t("corporateStructure.group.hiddenParent")}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {t("corporateStructure.group.parentReadOnly")}
                    </p>
                    {/* Unlinking needs no consent from the parent. */}
                    <Button
                      type="button"
                      variant="outline"
                      size="sm"
                      disabled={readOnly}
                      onClick={() =>
                        setState((s) => ({
                          ...s,
                          parentCompanyId: null,
                          parentOwnershipPercent: "",
                        }))
                      }
                    >
                      {t("corporateStructure.group.removeParent")}
                    </Button>
                  </div>
                ) : (
                  <Select
                    value={state.parentCompanyId ?? NO_PARENT}
                    onValueChange={(v) =>
                      setState((s) => ({
                        ...s,
                        parentCompanyId: v === NO_PARENT ? null : v,
                      }))
                    }
                    disabled={readOnly}
                  >
                    <SelectTrigger id="parent">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={NO_PARENT}>
                        {t("corporateStructure.group.none")}
                      </SelectItem>
                      {data.group.parentCandidates.map((c) => (
                        <SelectItem key={c.id} value={c.id}>
                          {c.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )}
              </div>
              <div className="space-y-2">
                <Label htmlFor="ownership">
                  {t("corporateStructure.group.ownership")}
                </Label>
                <Input
                  id="ownership"
                  inputMode="decimal"
                  placeholder="60"
                  disabled={readOnly || !state.parentCompanyId}
                  aria-invalid={!!issues.ownership}
                  value={state.parentOwnershipPercent}
                  onChange={(e) =>
                    setState((s) => ({
                      ...s,
                      parentOwnershipPercent: e.target.value,
                    }))
                  }
                />
                {issues.ownership ? (
                  <p className="text-xs text-destructive">
                    {t(issues.ownership)}
                  </p>
                ) : null}
              </div>
            </div>
          )}
          {data.group.subsidiaries.length > 0 ? (
            <div className="text-sm">
              <span className="font-medium">
                {t("corporateStructure.group.subsidiaries")}:
              </span>{" "}
              {data.group.subsidiaries.map((c) => c.name).join(", ")}
            </div>
          ) : null}
          {data.group.hiddenSubsidiaryCount > 0 ? (
            <p className="text-xs text-muted-foreground">
              {t("corporateStructure.group.hiddenSubsidiaries", {
                count: data.group.hiddenSubsidiaryCount,
              })}
            </p>
          ) : null}
        </Section>
      </fieldset>

      {readOnly ? null : (
        <div className="flex justify-end">
          <Button
            type="submit"
            loading={mutation.isLoading}
            disabled={hasFormIssues(state)}
          >
            {t("corporateStructure.save")}
          </Button>
        </div>
      )}
    </form>
  );
}
