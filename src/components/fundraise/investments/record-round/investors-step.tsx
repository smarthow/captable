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
import { ZodRoundInvestorSchema } from "@/lib/fundraise/schema";
import {
  useFormValueState,
  useFormValueUpdater,
} from "@/providers/form-value-provider";
import { zodResolver } from "@hookform/resolvers/zod";
import { RiAddLine, RiDeleteBinLine } from "@remixicon/react";
import { useFieldArray, useForm, useWatch } from "react-hook-form";
import { NumericFormat } from "react-number-format";
import { z } from "zod";
import {
  type RecordRoundFormValues,
  type RecordRoundOptions,
  dateInputValue,
} from "./types";

const formSchema = z.object({
  investors: z
    .array(ZodRoundInvestorSchema)
    .min(1, "Add at least one investor"),
});
type TFormInput = z.input<typeof formSchema>;

export function InvestorsStep({ stakeholders, currency }: RecordRoundOptions) {
  const { next } = useStepper();
  const setValue = useFormValueUpdater<Partial<RecordRoundFormValues>>();
  const saved = useFormValueState<Partial<RecordRoundFormValues>>().investors;
  const emptyInvestor = {
    stakeholderId: "",
    originalAmount: "",
    originalCurrency: currency,
  };
  const form = useForm<TFormInput>({
    resolver: zodResolver(formSchema),
    // Seeded from the shared state so going Back keeps what was entered.
    defaultValues: {
      investors: saved?.length ? saved : [emptyInvestor],
    },
  });
  const { fields, append, remove } = useFieldArray({
    control: form.control,
    name: "investors",
  });
  const investors = useWatch({ control: form.control, name: "investors" });

  const onSubmit = (data: TFormInput) => {
    setValue({ investors: formSchema.parse(data).investors });
    next();
  };

  return (
    <Form {...form}>
      <form
        onSubmit={form.handleSubmit(onSubmit)}
        className="flex flex-col gap-y-4"
      >
        <div className="flex max-h-[55vh] flex-col gap-y-3 overflow-y-auto pr-1">
          {fields.map((f, i) => {
            const foreign =
              (investors?.[i]?.originalCurrency ?? currency).toUpperCase() !==
              currency.toUpperCase();
            return (
              <div
                key={f.id}
                className="grid grid-cols-6 gap-2 rounded-md border p-3"
              >
                <FormField
                  control={form.control}
                  name={`investors.${i}.stakeholderId`}
                  render={({ field }) => (
                    <FormItem className="col-span-3">
                      <FormLabel>Investor</FormLabel>
                      <Select
                        onValueChange={field.onChange}
                        value={field.value}
                      >
                        <FormControl>
                          <SelectTrigger>
                            <SelectValue placeholder="Select stakeholder" />
                          </SelectTrigger>
                        </FormControl>
                        <SelectContent>
                          {stakeholders.map((s) => (
                            <SelectItem key={s.id} value={s.id}>
                              {s.name}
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
                  name={`investors.${i}.originalAmount`}
                  render={({ field }) => (
                    <FormItem className="col-span-2">
                      <FormLabel>Amount</FormLabel>
                      <FormControl>
                        <NumericFormat
                          thousandSeparator
                          decimalScale={4}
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
                  name={`investors.${i}.originalCurrency`}
                  render={({ field }) => (
                    <FormItem>
                      <FormLabel>Currency</FormLabel>
                      <FormControl>
                        <Input
                          maxLength={3}
                          className="uppercase"
                          {...field}
                          onChange={(e) =>
                            field.onChange(e.target.value.toUpperCase())
                          }
                        />
                      </FormControl>
                      <FormMessage className="text-xs font-light" />
                    </FormItem>
                  )}
                />
                {foreign ? (
                  <>
                    <FormField
                      control={form.control}
                      name={`investors.${i}.fxRate`}
                      render={({ field }) => (
                        <FormItem className="col-span-3">
                          <FormLabel>
                            FX rate ({currency} per 1{" "}
                            {investors?.[i]?.originalCurrency})
                          </FormLabel>
                          <FormControl>
                            <NumericFormat
                              decimalScale={8}
                              allowNegative={false}
                              value={field.value ?? ""}
                              customInput={Input}
                              onValueChange={(v) =>
                                field.onChange(v.value || undefined)
                              }
                            />
                          </FormControl>
                          <FormMessage className="text-xs font-light" />
                        </FormItem>
                      )}
                    />
                    <FormField
                      control={form.control}
                      name={`investors.${i}.fxDate`}
                      render={({ field }) => (
                        <FormItem className="col-span-3">
                          <FormLabel>FX date</FormLabel>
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
                  </>
                ) : null}
                <FormField
                  control={form.control}
                  name={`investors.${i}.shares`}
                  render={({ field }) => (
                    <FormItem className="col-span-5">
                      <FormLabel>Shares (optional override)</FormLabel>
                      <FormControl>
                        <NumericFormat
                          thousandSeparator
                          decimalScale={0}
                          allowNegative={false}
                          placeholder="Computed from amount ÷ price"
                          value={field.value ?? ""}
                          customInput={Input}
                          onValueChange={(v) =>
                            field.onChange(v.value || undefined)
                          }
                        />
                      </FormControl>
                      <FormMessage className="text-xs font-light" />
                    </FormItem>
                  )}
                />
                <div className="flex items-end justify-end">
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label="Remove investor"
                    disabled={fields.length === 1}
                    onClick={() => remove(i)}
                  >
                    <RiDeleteBinLine className="h-4 w-4" />
                  </Button>
                </div>
              </div>
            );
          })}
        </div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          className="self-start"
          onClick={() => append(emptyInvestor)}
        >
          <RiAddLine className="mr-1 h-4 w-4" /> Add investor
        </Button>
        <StepperModalFooter>
          <StepperPrev>Back</StepperPrev>
          <Button type="submit">Review</Button>
        </StepperModalFooter>
      </form>
    </Form>
  );
}
