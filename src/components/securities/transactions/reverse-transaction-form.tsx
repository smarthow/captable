"use client";

import { Button } from "@/components/ui/button";
import {
  Form,
  FormControl,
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
  LedgerRowDto,
  PartyRef,
  TransactionMutationResult,
} from "@/lib/transactions/dto";
import { formatLedgerDate, formatQuantity } from "@/lib/transactions/format";
import { describeEntry } from "@/lib/transactions/labels";
import type { ReversalInputSchema } from "@/lib/transactions/schemas";
import { zodResolver } from "@hookform/resolvers/zod";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { z } from "zod";

const ReverseFormSchema = z.object({
  effectiveDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
  approvalDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Pick a date"),
  documentId: z.string(),
  reason: z.string().trim().min(3, "Explain why this entry is reversed"),
});

type ReverseFormValues = z.infer<typeof ReverseFormSchema>;
type ReversalApiInput = z.input<typeof ReversalInputSchema>;

const NONE = "__none__";
const day = (value: string) => new Date(`${value}T00:00:00.000Z`);

interface ReverseTransactionFormProps {
  row: LedgerRowDto;
  documents: PartyRef[];
  today: string;
  onSubmit: (input: ReversalApiInput) => Promise<TransactionMutationResult>;
  onDone: (
    result: Extract<TransactionMutationResult, { success: true }>,
  ) => void;
}

export function ReverseTransactionForm({
  row,
  documents,
  today,
  onSubmit,
  onDone,
}: ReverseTransactionFormProps) {
  const form = useForm<ReverseFormValues>({
    resolver: zodResolver(ReverseFormSchema),
    defaultValues: {
      effectiveDate: today,
      approvalDate: today,
      documentId: "",
      reason: "",
    },
  });
  const [formError, setFormError] = useState<string | null>(null);

  const submit = async (values: ReverseFormValues) => {
    setFormError(null);
    let result: TransactionMutationResult;
    try {
      result = await onSubmit({
        transactionId: row.id,
        effectiveDate: day(values.effectiveDate),
        approvalDate: day(values.approvalDate),
        documentId: values.documentId || undefined,
        reason: values.reason,
      });
    } catch (error) {
      setFormError(
        error instanceof Error && error.message
          ? error.message
          : "Could not reverse the transaction. Please try again.",
      );
      return;
    }
    if (result.success) {
      onDone(result);
      return;
    }
    setFormError(
      result.issues.map((i) => i.message).join(" ") || result.message,
    );
  };

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(submit)}
        className="grid grid-cols-1 gap-4 sm:grid-cols-2"
        data-testid="reverse-form"
      >
        <div className="rounded-md border bg-white p-3 text-sm sm:col-span-2">
          <p className="font-medium">
            {describeEntry(row)} · {formatQuantity(row.quantity)} units
          </p>
          <p className="text-muted-foreground">
            Effective {formatLedgerDate(row.effectiveDate)}
            {row.certificateNumber &&
              ` · certificate ${row.certificateNumber} will be voided`}
          </p>
          <p className="mt-2 text-muted-foreground">
            The original entry stays in the ledger. A new entry with the
            opposite effect is appended and linked to it.
          </p>
        </div>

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
                  {documents.map((d) => (
                    <SelectItem key={d.id} value={d.id}>
                      {d.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              <FormMessage />
            </FormItem>
          )}
        />
        <FormField
          control={form.control}
          name="reason"
          render={({ field }) => (
            <FormItem className="sm:col-span-2">
              <FormLabel>Reason</FormLabel>
              <FormControl>
                <Textarea rows={3} {...field} />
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
          <Button
            type="submit"
            variant="destructive"
            disabled={form.formState.isSubmitting}
          >
            {form.formState.isSubmitting ? "Reversing…" : "Reverse entry"}
          </Button>
        </div>
      </form>
    </Form>
  );
}
