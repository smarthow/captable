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
import {
  StepperModalFooter,
  StepperPrev,
  useStepper,
} from "@/components/ui/stepper";
import { ROUND_TYPES, ZodRoundDetailsSchema } from "@/lib/fundraise/schema";
import {
  useFormValueState,
  useFormValueUpdater,
} from "@/providers/form-value-provider";
import { zodResolver } from "@hookform/resolvers/zod";
import { useForm } from "react-hook-form";
import { NumericFormat } from "react-number-format";
import type { z } from "zod";
import {
  type RecordRoundFormValues,
  type RecordRoundOptions,
  dateInputValue,
} from "./types";

type TDetailsInput = z.input<typeof ZodRoundDetailsSchema>;

export function RoundDetailsStep({
  shareClasses,
  currency,
}: RecordRoundOptions) {
  const { next } = useStepper();
  const setValue = useFormValueUpdater<Partial<RecordRoundFormValues>>();
  // Seeded from the shared state so going Back keeps what was entered.
  const saved = useFormValueState<Partial<RecordRoundFormValues>>().details;
  const form = useForm<TDetailsInput>({
    resolver: zodResolver(ZodRoundDetailsSchema),
    defaultValues: saved
      ? saved
      : { name: "", roundType: "SEED", pricePerShare: "" },
  });

  const onSubmit = (data: TDetailsInput) => {
    const parsed = ZodRoundDetailsSchema.parse(data);
    setValue({ details: parsed });
    next();
  };

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex flex-col gap-y-4"
      >
        <div className="grid grid-cols-2 gap-4">
          <FormField
            control={form.control}
            name="name"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Round name</FormLabel>
                <FormControl>
                  <Input placeholder="Seed" {...field} />
                </FormControl>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="roundType"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Round type</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {ROUND_TYPES.map((t) => (
                      <SelectItem key={t} value={t}>
                        {t.replaceAll("_", " ")}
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
            name="shareClassId"
            render={({ field }) => (
              <FormItem className="col-span-2">
                <FormLabel>Share class issued</FormLabel>
                <Select onValueChange={field.onChange} value={field.value}>
                  <FormControl>
                    <SelectTrigger>
                      <SelectValue placeholder="Select a share class" />
                    </SelectTrigger>
                  </FormControl>
                  <SelectContent>
                    {shareClasses.map((sc) => (
                      <SelectItem key={sc.id} value={sc.id}>
                        {sc.name}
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
            name="pricePerShare"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Price per share ({currency})</FormLabel>
                <FormControl>
                  <NumericFormat
                    thousandSeparator
                    decimalScale={8}
                    allowNegative={false}
                    value={field.value}
                    customInput={Input}
                    onValueChange={(v) => field.onChange(v.value)}
                  />
                </FormControl>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="preMoneyValuation"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Pre-money ({currency}, optional)</FormLabel>
                <FormControl>
                  <NumericFormat
                    thousandSeparator
                    decimalScale={2}
                    allowNegative={false}
                    value={field.value ?? ""}
                    customInput={Input}
                    onValueChange={(v) => field.onChange(v.value || undefined)}
                  />
                </FormControl>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="closingDate"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Closing date</FormLabel>
                <FormControl>
                  <Input
                    type="date"
                    value={dateInputValue(field.value)}
                    onChange={(e) => field.onChange(e.target.value)}
                  />
                </FormControl>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />
          <FormField
            control={form.control}
            name="boardApprovalDate"
            render={({ field }) => (
              <FormItem>
                <FormLabel>Board approval (optional)</FormLabel>
                <FormControl>
                  <Input
                    type="date"
                    value={dateInputValue(field.value)}
                    onChange={(e) =>
                      field.onChange(e.target.value || undefined)
                    }
                  />
                </FormControl>
                <FormMessage className="text-xs font-light" />
              </FormItem>
            )}
          />
        </div>
        <StepperModalFooter>
          <StepperPrev>Back</StepperPrev>
          <Button type="submit">Save & Continue</Button>
        </StepperModalFooter>
      </form>
    </Form>
  );
}
