"use client";

import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/popover";
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import type { PartyRef } from "@/lib/transactions/dto";
import {
  EMPTY_LEDGER_FILTER,
  type LedgerFilterState,
  countActiveFilters,
} from "@/lib/transactions/filters";
import { TRANSACTION_TYPE_LABELS } from "@/lib/transactions/labels";
import { TRANSACTION_TYPES } from "@/lib/transactions/types";
import { RiFilter3Line } from "@remixicon/react";

const ALL = "__all__";

interface LedgerFiltersProps {
  value: LedgerFilterState;
  onChange: (value: LedgerFilterState) => void;
  stakeholders: PartyRef[];
  shareClasses: PartyRef[];
  equityPlans: PartyRef[];
}

export function LedgerFilters({
  value,
  onChange,
  stakeholders,
  shareClasses,
  equityPlans,
}: LedgerFiltersProps) {
  const set = (patch: Partial<LedgerFilterState>) =>
    onChange({ ...value, ...patch });
  const active = countActiveFilters(value);

  return (
    <div
      className="flex flex-wrap items-end gap-3"
      data-testid="ledger-filters"
    >
      <Popover>
        <PopoverTrigger asChild>
          <Button variant="outline" size="sm" className="h-9">
            <RiFilter3Line className="mr-1 h-4 w-4" aria-hidden />
            Type
            {value.types.length > 0 && (
              <span className="ml-1 rounded bg-primary px-1.5 text-xs text-primary-foreground">
                {value.types.length}
              </span>
            )}
          </Button>
        </PopoverTrigger>
        <PopoverContent className="w-56 p-2" align="start">
          {TRANSACTION_TYPES.map((type) => {
            const checked = value.types.includes(type);
            return (
              <label
                key={type}
                className="flex cursor-pointer items-center gap-2 rounded px-2 py-1.5 text-sm hover:bg-muted"
              >
                <Checkbox
                  checked={checked}
                  onCheckedChange={(next) =>
                    set({
                      types: next
                        ? [...value.types, type]
                        : value.types.filter((t) => t !== type),
                    })
                  }
                />
                {TRANSACTION_TYPE_LABELS[type]}
              </label>
            );
          })}
        </PopoverContent>
      </Popover>

      <Select
        value={value.security || ALL}
        onValueChange={(next) => set({ security: next === ALL ? "" : next })}
      >
        <SelectTrigger className="h-9 w-48" aria-label="Security">
          <SelectValue placeholder="All securities" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All securities</SelectItem>
          {shareClasses.length > 0 && (
            <SelectGroup>
              <SelectLabel>Share classes</SelectLabel>
              {shareClasses.map((c) => (
                <SelectItem key={c.id} value={`class:${c.id}`}>
                  {c.name}
                </SelectItem>
              ))}
            </SelectGroup>
          )}
          {equityPlans.length > 0 && (
            <SelectGroup>
              <SelectLabel>Equity plans</SelectLabel>
              {equityPlans.map((p) => (
                <SelectItem key={p.id} value={`plan:${p.id}`}>
                  {p.name}
                </SelectItem>
              ))}
            </SelectGroup>
          )}
        </SelectContent>
      </Select>

      <Select
        value={value.stakeholderId || ALL}
        onValueChange={(next) =>
          set({ stakeholderId: next === ALL ? "" : next })
        }
      >
        <SelectTrigger className="h-9 w-48" aria-label="Stakeholder">
          <SelectValue placeholder="All stakeholders" />
        </SelectTrigger>
        <SelectContent>
          <SelectItem value={ALL}>All stakeholders</SelectItem>
          {stakeholders.map((s) => (
            <SelectItem key={s.id} value={s.id}>
              {s.name}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>

      <div className="flex items-end gap-2">
        <div className="grid gap-1">
          <Label
            htmlFor="ledger-from"
            className="text-xs text-muted-foreground"
          >
            From
          </Label>
          <Input
            id="ledger-from"
            type="date"
            className="h-9 w-40"
            value={value.from}
            max={value.to || undefined}
            onChange={(e) => set({ from: e.target.value })}
          />
        </div>
        <div className="grid gap-1">
          <Label htmlFor="ledger-to" className="text-xs text-muted-foreground">
            To
          </Label>
          <Input
            id="ledger-to"
            type="date"
            className="h-9 w-40"
            value={value.to}
            min={value.from || undefined}
            onChange={(e) => set({ to: e.target.value })}
          />
        </div>
      </div>

      {active > 0 && (
        <Button
          variant="ghost"
          size="sm"
          className="h-9"
          onClick={() => onChange(EMPTY_LEDGER_FILTER)}
        >
          Reset ({active})
        </Button>
      )}
    </div>
  );
}
