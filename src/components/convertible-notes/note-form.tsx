"use client";

import { uploadFile } from "@/common/uploads";
import { popModal } from "@/components/modals";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { LinearCombobox } from "@/components/ui/combobox";
import {
  Form,
  FormControl,
  FormDescription,
  FormField,
  FormItem,
  FormLabel,
  FormMessage,
} from "@/components/ui/form";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import { Textarea } from "@/components/ui/textarea";
import Uploader from "@/components/ui/uploader";
import { isConvertible } from "@/lib/captable/convertible-note";
import { addMonthsUtc } from "@/lib/captable/interest";
import { invariant } from "@/lib/error";
import { TAG } from "@/lib/tags";
import { api } from "@/trpc/react";
import { ZodConvertibleNoteFieldsSchema } from "@/trpc/routers/convertible-note/schema";
import type { RouterOutputs } from "@/trpc/shared";
import { zodResolver } from "@hookform/resolvers/zod";
import { useSession } from "next-auth/react";
import { useRouter } from "next/navigation";
import { useState } from "react";
import type { FileWithPath } from "react-dropzone";
import { useForm, useWatch } from "react-hook-form";
import { NumericFormat } from "react-number-format";
import { toast } from "sonner";
import type { z } from "zod";

type FormInput = z.input<typeof ZodConvertibleNoteFieldsSchema>;
type FormOutput = z.output<typeof ZodConvertibleNoteFieldsSchema>;
type Note = RouterOutputs["convertibleNote"]["get"];
type Stakeholders = RouterOutputs["stakeholder"]["getStakeholders"];
type Templates = RouterOutputs["convertibleNote"]["templates"];

const NONE = "__none__";

const ACCRUALS = [
  ["DAILY", "Daily"],
  ["MONTHLY", "Monthly"],
  ["SEMI_ANNUALLY", "Semi-annually"],
  ["ANNUALLY", "Annually"],
  ["CONTINUOUSLY", "Continuously"],
] as const;

const toDateInput = (d: Date | null | undefined) =>
  d ? new Date(d).toISOString().slice(0, 10) : "";

function defaultsFor(note: Note | undefined, templates: Templates): FormInput {
  const first = templates.templates[0];
  if (!note) {
    return {
      instrumentTemplateCode: first?.code ?? "",
      stakeholderId: "",
      capital: "",
      currency: templates.functionalCurrency,
      conversionCap: first?.defaults.conversionCap ?? "",
      discountRate: first?.defaults.discountRatePct ?? "",
      mfn: false,
      additionalTerms: "",
      interestRate: first?.defaults.interestRatePct ?? "",
      interestMethod: first?.defaults.interestMethod ?? null,
      interestAccrual: null,
      interestPaymentSchedule: null,
      issueDate: "",
      boardApprovalDate: "",
      maturityDate: "",
    };
  }
  return {
    instrumentTemplateCode: note.instrumentTemplateCode ?? "",
    stakeholderId: note.stakeholder.id,
    capital: note.capital,
    currency: note.currency,
    conversionCap: note.conversionCap ?? "",
    discountRate: note.discountRatePct ?? "",
    mfn: note.mfn ?? false,
    additionalTerms: note.additionalTerms ?? "",
    interestRate: note.interestRatePct ?? "",
    interestMethod: note.interestMethod,
    interestAccrual: note.interestAccrual,
    interestPaymentSchedule:
      note.interestPaymentSchedule as FormInput["interestPaymentSchedule"],
    issueDate: toDateInput(note.issueDate),
    boardApprovalDate: toDateInput(note.boardApprovalDate),
    maturityDate: toDateInput(note.maturityDate),
  };
}

interface ConvertibleNoteFormProps {
  note?: Note;
  stakeholders: Stakeholders;
  templates: Templates;
}

export function ConvertibleNoteForm({
  note,
  stakeholders,
  templates,
}: ConvertibleNoteFormProps) {
  const router = useRouter();
  const { data: session } = useSession();
  const [files, setFiles] = useState<FileWithPath[]>([]);
  const [submitting, setSubmitting] = useState(false);

  const form = useForm<FormInput, unknown, FormOutput>({
    resolver: zodResolver(ZodConvertibleNoteFieldsSchema),
    defaultValues: defaultsFor(note, templates),
  });

  const { mutateAsync: createBucket } = api.bucket.create.useMutation();
  const createNote = api.convertibleNote.create.useMutation();
  const updateNote = api.convertibleNote.update.useMutation();

  const [interestRate, interestMethod, currency] = useWatch({
    control: form.control,
    name: ["interestRate", "interestMethod", "currency"],
  });
  const hasInterest = !!interestRate;
  // Holder, principal, currency and issue date are recorded in the ledger
  // once a note is active; the server rejects changes to them.
  const ledgerLocked = !!note && isConvertible(note.status);

  const stakeholderOptions = stakeholders.map((sh) => ({
    value: sh.id,
    label: sh.institutionName ? `${sh.institutionName} - ${sh.name}` : sh.name,
  }));

  /** Prefills a new note with the chosen template's default terms. */
  const applyTemplateDefaults = (code: string) => {
    const t = templates.templates.find((o) => o.code === code);
    if (!t || note) return;
    const d = t.defaults;
    if (d.conversionCap) form.setValue("conversionCap", d.conversionCap);
    if (d.discountRatePct) form.setValue("discountRate", d.discountRatePct);
    if (d.interestRatePct) form.setValue("interestRate", d.interestRatePct);
    if (d.interestMethod) form.setValue("interestMethod", d.interestMethod);
  };

  /** Suggests a maturity date from the template term when none is set. */
  const suggestMaturity = (issueDate: string) => {
    const code = form.getValues("instrumentTemplateCode");
    const term = templates.templates.find((o) => o.code === code)?.defaults
      .termMonths;
    if (!term || !issueDate || form.getValues("maturityDate")) return;
    const maturity = addMonthsUtc(new Date(`${issueDate}T00:00:00Z`), term);
    form.setValue("maturityDate", maturity.toISOString().slice(0, 10));
  };

  const onSubmit = async (values: FormOutput) => {
    invariant(session, "session not found");
    setSubmitting(true);
    try {
      const documents: { bucketId: string; name: string }[] = [];
      for (const file of files) {
        const { key, mimeType, name, size } = await uploadFile(file, {
          identifier: session.user.companyPublicId,
          keyPrefix: "convertible-notes",
        });
        const bucket = await createBucket({
          key,
          mimeType,
          name,
          size,
          tags: [TAG.CONVERTIBLE_NOTE],
        });
        documents.push({ bucketId: bucket.id, name: bucket.name });
      }

      if (note) {
        await updateNote.mutateAsync({ id: note.id, note: values, documents });
        toast.success(`Convertible note ${note.publicId} updated.`);
      } else {
        const { note: created } = await createNote.mutateAsync({
          note: values,
          documents,
        });
        toast.success(`Convertible note ${created.publicId} created as draft.`);
      }
      popModal();
      router.refresh();
    } catch (error) {
      toast.error(
        error instanceof Error ? error.message : "Could not save the note.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  if (!templates.templates.length) {
    return (
      <p className="text-sm text-muted-foreground">
        No convertible-note instrument is enabled for this company. Enable one
        in the company settings to record notes.
      </p>
    );
  }

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex flex-col gap-y-6"
      >
        {ledgerLocked ? (
          <p className="rounded-md border bg-muted/40 p-3 text-sm text-muted-foreground">
            This note is recorded in the ledger. Investor, principal, currency
            and issue date can no longer be changed; cancel the note and issue a
            new one to correct them.
          </p>
        ) : null}

        <section className="grid gap-4 md:grid-cols-2">
          <FormField
            control={form.control}
            name="instrumentTemplateCode"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Instrument</FormLabel>
                <Select
                  value={field.value || undefined}
                  onValueChange={(code) => {
                    field.onChange(code);
                    applyTemplateDefaults(code);
                  }}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Select instrument" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {templates.templates.map((t) => (
                      <SelectItem key={t.code} value={t.code}>
                        {t.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="stakeholderId"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Investor</FormLabel>
                {ledgerLocked ? (
                  <Input
                    disabled
                    value={
                      stakeholderOptions.find((o) => o.value === field.value)
                        ?.label ?? ""
                    }
                  />
                ) : (
                  <LinearCombobox
                    options={stakeholderOptions}
                    defaultOption={stakeholderOptions.find(
                      (o) => o.value === field.value,
                    )}
                    onValueChange={(option) => field.onChange(option.value)}
                  />
                )}
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="capital"
            render={({ field: { onChange, value, ...rest } }) => (
              <FormItem>
                <FormLabel>Principal</FormLabel>
                <FormControl>
                  <NumericFormat
                    {...rest}
                    disabled={ledgerLocked}
                    value={value as string}
                    thousandSeparator
                    decimalScale={2}
                    allowNegative={false}
                    customInput={Input}
                    onValueChange={(v) => onChange(v.value)}
                  />
                </FormControl>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="currency"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Currency</FormLabel>
                <FormControl>
                  <Input
                    {...field}
                    disabled={ledgerLocked}
                    maxLength={3}
                    className="uppercase"
                    placeholder="ISO 4217, e.g. USD"
                  />
                </FormControl>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="conversionCap"
            render={({ field: { onChange, value, ...rest } }) => (
              <FormItem>
                <FormLabel>Valuation cap (optional)</FormLabel>
                <FormControl>
                  <NumericFormat
                    {...rest}
                    value={(value as string | null) ?? ""}
                    thousandSeparator
                    decimalScale={2}
                    allowNegative={false}
                    suffix={currency ? ` ${currency}` : undefined}
                    customInput={Input}
                    onValueChange={(v) => onChange(v.value)}
                  />
                </FormControl>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="discountRate"
            render={({ field: { onChange, value, ...rest } }) => (
              <FormItem>
                <FormLabel>Discount (optional)</FormLabel>
                <FormControl>
                  <NumericFormat
                    {...rest}
                    value={(value as string | null) ?? ""}
                    decimalScale={4}
                    allowNegative={false}
                    suffix=" %"
                    customInput={Input}
                    onValueChange={(v) => onChange(v.value)}
                  />
                </FormControl>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="mfn"
            render={({ field }) => (
              <FormItem className="flex flex-row items-start space-x-3 space-y-0 rounded-md border p-4 md:col-span-2">
                <FormControl>
                  <Checkbox
                    checked={!!field.value}
                    onCheckedChange={field.onChange}
                  />
                </FormControl>
                <div className="space-y-1 leading-none">
                  <FormLabel>Most favored nation (MFN)</FormLabel>
                  <FormDescription>
                    The holder may adopt better terms granted to later
                    convertible investors.
                  </FormDescription>
                </div>
              </FormItem>
            )}
          />
        </section>

        <section className="grid gap-4 md:grid-cols-2">
          <h4 className="font-medium md:col-span-2">Interest</h4>
          <FormField
            control={form.control}
            name="interestRate"
            render={({ field: { onChange, value, ...rest } }) => (
              <FormItem>
                <FormLabel>Annual rate (optional)</FormLabel>
                <FormControl>
                  <NumericFormat
                    {...rest}
                    value={(value as string | null) ?? ""}
                    decimalScale={4}
                    allowNegative={false}
                    suffix=" %"
                    customInput={Input}
                    onValueChange={(v) => onChange(v.value)}
                  />
                </FormControl>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="interestMethod"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Method</FormLabel>
                <Select
                  disabled={!hasInterest}
                  value={field.value ?? NONE}
                  onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value={NONE}>—</SelectItem>
                    <SelectItem value="SIMPLE">Simple</SelectItem>
                    <SelectItem value="COMPOUND">Compound</SelectItem>
                  </SelectContent>
                </Select>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="interestAccrual"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Compounding</FormLabel>
                <Select
                  disabled={!hasInterest || interestMethod !== "COMPOUND"}
                  value={field.value ?? NONE}
                  onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value={NONE}>—</SelectItem>
                    {ACCRUALS.map(([value, label]) => (
                      <SelectItem key={value} value={value}>
                        {label}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />

          <FormField
            control={form.control}
            name="interestPaymentSchedule"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Payment schedule</FormLabel>
                <Select
                  disabled={!hasInterest}
                  value={field.value ?? NONE}
                  onValueChange={(v) => field.onChange(v === NONE ? null : v)}
                >
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    <SelectItem value={NONE}>—</SelectItem>
                    <SelectItem value="DEFERRED">
                      Deferred (paid on conversion)
                    </SelectItem>
                    <SelectItem value="PAY_AT_MATURITY">
                      Paid at maturity
                    </SelectItem>
                  </SelectContent>
                </Select>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />
        </section>

        <section className="grid gap-4 md:grid-cols-3">
          <h4 className="font-medium md:col-span-3">Dates</h4>
          {(
            [
              ["issueDate", "Issue date"],
              ["boardApprovalDate", "Board approval date"],
              ["maturityDate", "Maturity date"],
            ] as const
          ).map(([name, label]) => (
            <FormField
              key={name}
              control={form.control}
              name={name}
              render={({ field }) => (
                <FormItem>
                  <FormLabel>{label}</FormLabel>
                  <FormControl>
                    <Input
                      type="date"
                      {...field}
                      disabled={ledgerLocked && name === "issueDate"}
                      value={(field.value as string | null) ?? ""}
                      onBlur={(e) => {
                        field.onBlur();
                        if (name === "issueDate")
                          suggestMaturity(e.target.value);
                      }}
                    />
                  </FormControl>
                  <FormMessage className="text-xs font-light" />
                </FormItem>
              )}
            />
          ))}
        </section>

        <FormField
          control={form.control}
          name="additionalTerms"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Additional terms (optional)</FormLabel>
              <FormControl>
                <Textarea {...field} value={field.value ?? ""} rows={3} />
              </FormControl>
              <FormMessage className="text-xs font-light" />
            </FormItem>
          )}
        />

        <section className="flex flex-col gap-2">
          <h4 className="font-medium">Documents</h4>
          {note?.documents.length ? (
            <ul className="text-sm text-muted-foreground">
              {note.documents.map((doc) => (
                <li key={doc.id}>{doc.name}</li>
              ))}
            </ul>
          ) : null}
          <Uploader
            multiple
            shouldUpload={false}
            onSuccess={(selected) => setFiles(selected)}
            accept={{ "application/pdf": [".pdf"] }}
          />
          {files.length ? (
            <p className="text-sm text-muted-foreground">
              {files.length} file{files.length === 1 ? "" : "s"} will be
              attached on save.
            </p>
          ) : null}
        </section>

        <div className="flex justify-end gap-2">
          <Button type="button" variant="outline" onClick={() => popModal()}>
            Cancel
          </Button>
          <Button type="submit" loading={submitting}>
            {note ? "Save changes" : "Create draft"}
          </Button>
        </div>
      </form>
    </Form>
  );
}
