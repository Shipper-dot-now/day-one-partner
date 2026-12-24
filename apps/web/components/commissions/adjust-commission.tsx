"use client";

import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useState } from "react";
import { toast } from "sonner";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import {
  adjustmentRequest,
  adjustSchema,
  emptyAdjustment,
} from "./adjust-values";
import { adjustError, useAdjustCommission } from "./queries";

type Commission = Schemas["Commission"];

const directions = [
  { value: "increase", label: "Increase by" },
  { value: "decrease", label: "Decrease by" },
] as const;

function AdjustForm({
  workspaceId,
  commission,
  onDone,
}: {
  workspaceId: string;
  commission: Commission;
  onDone: () => void;
}) {
  // One id per opened form: a retry after a lost answer can't adjust twice.
  const [id] = useState(() => crypto.randomUUID());
  const { currency, amount: net } = commission.net;
  const adjust = useAdjustCommission(workspaceId, commission.id, () => {
    toast.success("Commission adjusted");
    onDone();
  });
  const form = useAppForm({
    defaultValues: emptyAdjustment,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: adjustSchema(currency, BigInt(net)) },
    onSubmit: ({ value }) =>
      submitWith(adjust, adjustmentRequest(value, { currency, id })),
  });
  return (
    <form.AppForm>
      <form.Form
        aria-label="Adjust amount"
        className="space-y-4 rounded-md border p-4"
      >
        <p className="text-muted-foreground text-sm">
          Adds a correction to this commission's history; nothing already
          recorded changes. Now {formatMoney(commission.net)} is left of it, and
          it can't go below zero.
        </p>
        <div className="grid gap-4 sm:grid-cols-2">
          <form.AppField name="direction">
            {(field) => (
              <field.SelectField label="Change" options={directions} />
            )}
          </form.AppField>
          <form.AppField name="amount">
            {(field) => (
              <field.TextField
                label={`Amount (${currency})`}
                inputMode="decimal"
                placeholder="25.00"
              />
            )}
          </form.AppField>
        </div>
        <form.AppField name="reason">
          {(field) => (
            <field.TextareaField
              label="Reason"
              rows={2}
              description="Shown in this commission's history."
            />
          )}
        </form.AppField>
        <FormError error={adjustError(adjust.error)} />
        <div className="flex gap-2">
          <form.SubmitButton size="sm" pendingLabel="Saving…">
            Save adjustment
          </form.SubmitButton>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form.Form>
    </form.AppForm>
  );
}

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function AdjustmentList({
  adjustments,
}: {
  adjustments: Schemas["CommissionAdjustment"][];
}) {
  if (adjustments.length === 0)
    return <p className="text-sm">No adjustments yet.</p>;
  return (
    <ul className="divide-y">
      {adjustments.map((adjustment) => (
        <li key={adjustment.id} className="space-y-1 py-3">
          <div className="flex flex-wrap justify-between gap-2">
            <p className="break-words text-sm">{adjustment.reason}</p>
            <p className="font-medium tabular-nums">
              {BigInt(adjustment.amount.amount) > 0n ? "+" : ""}
              {formatMoney(adjustment.amount)}
            </p>
          </div>
          <p className="text-muted-foreground text-xs">
            {adjustment.by?.name ?? "Someone no longer in the workspace"} ·{" "}
            <time dateTime={adjustment.createdAt}>
              {date.format(new Date(adjustment.createdAt))}
            </time>
          </p>
        </li>
      ))}
    </ul>
  );
}

/** A commission's hand adjustments, and for managers, making one. */
export function CommissionAdjustments({
  workspaceId,
  detail,
  canManage,
}: {
  workspaceId: string;
  detail: Schemas["CommissionDetail"];
  canManage: boolean;
}) {
  const [open, setOpen] = useState(false);
  const adjustable =
    canManage &&
    detail.commission.status !== "rejected" &&
    !detail.entries.some((entry) => entry.kind === "superseded");
  return (
    <div className="space-y-4">
      <AdjustmentList adjustments={detail.adjustments} />
      {adjustable && !open && (
        <Button size="sm" variant="outline" onClick={() => setOpen(true)}>
          Adjust amount
        </Button>
      )}
      {adjustable && open && (
        <AdjustForm
          workspaceId={workspaceId}
          commission={detail.commission}
          onDone={() => setOpen(false)}
        />
      )}
    </div>
  );
}
