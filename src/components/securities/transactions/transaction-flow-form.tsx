"use client";

import { Button } from "@/components/ui/button";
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
import type {
  LedgerReferenceDataDto,
  TransactionMutationResult,
} from "@/lib/transactions/dto";
import {
  type FlowApiInput,
  FlowFormSchema,
  type FlowFormValues,
  availableForFlow,
  holdingsForFlow,
  toFlowApiInput,
} from "@/lib/transactions/flow-form";
import { formatQuantity } from "@/lib/transactions/format";
import { TRANSACTION_FLOW_DESCRIPTIONS } from "@/lib/transactions/labels";
import type { TransactionFlow } from "@/lib/transactions/types";
import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";

const FORM_FIELDS = new Set<string>([
  "securityId",
  "toStakeholderId",
  "shareClassId",
  "quantity",
  "pricePerShare",
  "effectiveDate",
  "approvalDate",
  "documentId",
  "notes",
]);

/** Maps server field names (shareId/optionId) back to the form field. */
const toFormField = (field?: string) => {
  if (field === "shareId" || field === "optionId") return "securityId";
  return field && FORM_FIELDS.has(field) ? field : undefined;
};

const NONE = "__none__";

interface TransactionFlowFormProps {
  flow: TransactionFlow;
  reference: LedgerReferenceDataDto;
  defaultSecurityId?: string;
  today: string;
  onSubmit: (input: FlowApiInput) => Promise<TransactionMutationResult>;
  onDone: (
    result: Extract<TransactionMutationResult, { success: true }>,
  ) => void;
}

export function TransactionFlowForm({
  flow,
  reference,
  defaultSecurityId,
  today,
  onSubmit,
  onDone,
}: TransactionFlowFormProps) {
  const form = useForm<FlowFormValues>({
    resolver: zodResolver(FlowFormSchema),
    defaultValues: {
      flow,
      securityId: defaultSecurityId ?? "",
      toStakeholderId: "",
      shareClassId: "",
      quantity: "",
      pricePerShare: "",
      effectiveDate: today,
      approvalDate: today,
      documentId: "",
      notes: "",
    },
  });
  const [formError, setFormError] = useState<string | null>(null);

  const holdings = holdingsForFlow(flow, reference.holdings);
  const selected = holdings.find((h) => h.id === form.watch("securityId"));
  const available = selected ? availableForFlow(flow, selected) : null;
  const isSubmitting = form.formState.isSubmitting;

  const submit = async (values: FlowFormValues) => {
    setFormError(null);
    let result: TransactionMutationResult;
    try {
      result = await onSubmit(toFlowApiInput(values, reference.holdings));
    } catch (error) {
      // Thrown errors (permission revoked, timeout, invalid input) instead of
      // a structured result: show them rather than failing silently.
      setFormError(
        error instanceof Error && error.message
          ? error.message
          : "Could not record the transaction. Please try again.",
      );
      return;
    }
    if (result.success) {
      onDone(result);
      return;
    }
    const unmapped: string[] = [];
    for (const issue of result.issues) {
      const field = toFormField(issue.field);
      if (field) {
        form.setError(field as keyof FlowFormValues, {
          message: issue.message,
        });
      } else {
        unmapped.push(issue.message);
      }
    }
    setFormError(unmapped.length ? unmapped.join(" ") : result.message);
  };

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(submit)}
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        data-testid={`flow-form-${flow}`}
      >
        <p className="text-sm text-muted-foreground sm:col-span-2">
          {TRANSACTION_FLOW_DESCRIPTIONS[flow]}
        </p>

        <FormField
          control={form.control}
          name="securityId"
          render={({ field }) => (
            <FormItem className="sm:col-span-2">
              <FormLabel>
                {flow === "exercise" ? "Option grant" : "Security"}
              </FormLabel>
              <Select onValueChange={field.onChange} value={field.value}>
                <FormControl>
                  <SelectTrigger>
                    <SelectValue placeholder="Select a certificate or grant" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  {holdings.length === 0 && (
                    <SelectItem value={NONE} disabled>
                      No eligible securities
                    </SelectItem>
                  )}
                  {holdings.map((h) => (
                    <SelectItem key={h.id} value={h.id}>
                      {h.label} · {h.stakeholder.name} ·{" "}
                      {h.shareClass?.name ?? h.equityPlan?.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {available && (
                <FormDescription>
                  {formatQuantity(available.quantity)} {available.label}{" "}
                  available as of today
                </FormDescription>
              )}
              <FormMessage />
            </FormItem>
          )}
        />

        {flow === "transfer" && (
          <FormField
            control={form.control}
            name="toStakeholderId"
            render={({ field }) => (
              <FormItem className="sm:col-span-2">
                <FormLabel>Transferee</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Select a stakeholder" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {reference.stakeholders
                      .filter((s) => s.id !== selected?.stakeholder.id)
                      .map((s) => (
                        <SelectItem key={s.id} value={s.id}>
                          {s.name}
                        </SelectItem>
                      ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
        )}

        {flow === "exercise" && (
          <FormField
            control={form.control}
            name="shareClassId"
            render={({ field }) => (
              <FormItem className="sm:col-span-2">
                <FormLabel>Issue shares in class</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Select a share class" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {reference.shareClasses.map((c) => (
                      <SelectItem key={c.id} value={c.id}>
                        {c.name} ({c.certificatePrefix}-…)
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                <FormMessage />
              </FormItem>
            )}
          />
        )}

        <FormField
          control={form.control}
          name="quantity"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Quantity</FormLabel>
              <FormControl>
                <Input inputMode="numeric" placeholder="0" {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {(flow === "transfer" || flow === "repurchase") && (
          <FormField
            control={form.control}
            name="pricePerShare"
            render={({ field }) => (
              <FormItem>
                <FormLabel>
                  Price per share
                  {flow === "transfer" && (
                    <span className="text-muted-foreground"> (optional)</span>
                  )}
                </FormLabel>
                <FormControl>
                  <Input inputMode="decimal" placeholder="0.00" {...field} />
                </FormControl>
                {selected && (
                  <FormDescription>In {selected.currency}</FormDescription>
                )}
                <FormMessage />
              </FormItem>
            )}
          />
        )}

        <FormField
          control={form.control}
          name="effectiveDate"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Effective date</FormLabel>
              <FormControl>
                <Input type="date" max={today} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="approvalDate"
          render={({ field }) => (
            <FormItem>
              <FormLabel>Approval date</FormLabel>
              <FormControl>
                <Input type="date" {...field} />
              </FormControl>
              <FormDescription>Board or authorized approver</FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="documentId"
          render={({ field }) => (
            <FormItem className="sm:col-span-2">
              <FormLabel>Supporting document</FormLabel>
              <Select
                onValueChange={(v) => field.onChange(v === NONE ? "" : v)}
                value={field.value || NONE}
              >
                <FormControl>
                  <SelectTrigger>
                    <SelectValue placeholder="None" />
                  </SelectTrigger>
                </FormControl>
                <SelectContent>
                  <SelectItem value={NONE}>None</SelectItem>
                  {reference.documents.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FormDescription>
                Upload documents in Documents, then link them here.
              </FormDescription>
              <FormMessage />
            </FormItem>
          )}
        />

        <FormField
          control={form.control}
          name="notes"
          render={({ field }) => (
            <FormItem className="sm:col-span-2">
              <FormLabel>Notes</FormLabel>
              <FormControl>
                <Textarea rows={2} {...field} />
              </FormControl>
              <FormMessage />
            </FormItem>
          )}
        />

        {formError && (
          <p
            role="alert"
            className="text-sm font-medium text-destructive sm:col-span-2"
          >
            {formError}
          </p>
        )}

        <div className="flex justify-end sm:col-span-2">
          <Button type="submit" disabled={isSubmitting}>
            {isSubmitting ? "Recording…" : "Record transaction"}
          </Button>
        </div>
      </form>
    </Form>
  );
}
