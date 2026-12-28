"use client";

import type { Schemas } from "@dop/api-client";
import type { ReportDimension } from "@dop/core";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { PRESETS, type PresetId } from "./presets";
import type { ReportFilters } from "./queries";

export const DIMENSION_LABELS: Record<ReportDimension, string> = {
  affiliate: "Affiliate",
  program: "Program",
  link: "Link",
  source: "How credited",
  referrer: "Traffic source",
  landing_page: "Landing page",
};

const DIMENSIONS = Object.keys(DIMENSION_LABELS) as ReportDimension[];

/** Range, program and what each row is. */
export function ReportFiltersBar({
  preset,
  onPreset,
  filters,
  onChange,
  programs,
}: {
  preset: PresetId;
  onPreset: (preset: PresetId) => void;
  filters: ReportFilters;
  onChange: (filters: ReportFilters) => void;
  programs: Schemas["Program"][];
}) {
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-end gap-3">
        <div className="grid gap-1.5">
          <Label htmlFor="report-range">Dates</Label>
          <NativeSelect
            id="report-range"
            value={preset}
            onChange={(e) => onPreset(e.target.value as PresetId)}
          >
            {PRESETS.map((p) => (
              <NativeSelectOption key={p.id} value={p.id}>
                {p.label}
              </NativeSelectOption>
            ))}
          </NativeSelect>
        </div>
        {preset === "custom" && (
          <>
            <div className="grid gap-1.5">
              <Label htmlFor="report-from">From</Label>
              <Input
                id="report-from"
                type="date"
                value={filters.from}
                max={filters.to}
                onChange={(e) =>
                  e.target.value &&
                  onChange({ ...filters, from: e.target.value })
                }
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="report-to">To</Label>
              <Input
                id="report-to"
                type="date"
                value={filters.to}
                min={filters.from}
                onChange={(e) =>
                  e.target.value && onChange({ ...filters, to: e.target.value })
                }
              />
            </div>
          </>
        )}
        {programs.length > 1 && (
          <div className="grid gap-1.5">
            <Label htmlFor="report-program">Program</Label>
            <NativeSelect
              id="report-program"
              value={filters.programId ?? ""}
              onChange={(e) =>
                onChange({ ...filters, programId: e.target.value || undefined })
              }
            >
              <NativeSelectOption value="">Every program</NativeSelectOption>
              {programs.map((p) => (
                <NativeSelectOption key={p.id} value={p.id}>
                  {p.name}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </div>
        )}
      </div>
      <Tabs
        value={filters.by}
        onValueChange={(by) =>
          onChange({ ...filters, by: by as ReportDimension })
        }
      >
        <TabsList className="h-auto flex-wrap">
          {DIMENSIONS.map((by) => (
            <TabsTrigger key={by} value={by}>
              {DIMENSION_LABELS[by]}
            </TabsTrigger>
          ))}
        </TabsList>
      </Tabs>
    </div>
  );
}
