"use client";

import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useState } from "react";
import { toast } from "sonner";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { describeCommission } from "@/lib/commission";
import {
  type RateScope,
  rateError,
  useRemoveRate,
  useSetRate,
} from "./affiliate-rate-queries";
import { CommissionFields } from "./commission-fields";
import {
  commissionFieldNames,
  commissionFormSchema,
  commissionFormValues,
  emptyCommission,
} from "./commission-values";

type Rule = Schemas["CommissionRule"];

function RateForm({
  scope,
  rule,
  onDone,
}: {
  scope: RateScope;
  rule: Rule | null;
  onDone: () => void;
}) {
  const save = useSetRate(scope, () => {
    toast.success("Custom rate saved");
    onDone();
  });
  const form = useAppForm({
    defaultValues: rule ? commissionFormValues(rule) : emptyCommission,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: commissionFormSchema },
    onSubmit: ({ value }) => submitWith(save, value),
  });
  return (
    <form.AppForm>
      <form.Form
        aria-label="Custom rate"
        className="space-y-4 rounded-md border p-4"
      >
        <p className="text-muted-foreground text-sm">
          Replaces the program's rate for commissions this affiliate earns from
          now on. Commissions already earned keep their rate.
        </p>
        <CommissionFields form={form} fields={commissionFieldNames} />
        <FormError error={rateError(save.error)} />
        <div className="flex gap-2">
          <form.SubmitButton size="sm" pendingLabel="Saving…">
            Save custom rate
          </form.SubmitButton>
          <Button type="button" size="sm" variant="ghost" onClick={onDone}>
            Cancel
          </Button>
        </div>
      </form.Form>
    </form.AppForm>
  );
}

/** The affiliate's custom rate, and for managers, setting or removing it. */
export function AffiliateRate({
  scope,
  rule,
  canManage,
}: {
  scope: RateScope;
  rule: Rule | null;
  canManage: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const remove = useRemoveRate(scope);
  if (!rule && !canManage) return null;
  return (
    <div className="basis-full space-y-3">
      {rule && (
        <p className="text-sm">Custom rate: {describeCommission(rule)}</p>
      )}
      {canManage && !editing && (
        <div className="flex flex-wrap gap-2">
          <Button variant="ghost" size="sm" onClick={() => setEditing(true)}>
            {rule ? "Change custom rate" : "Custom rate"}
          </Button>
          {rule && (
            <Button
              variant="ghost"
              size="sm"
              disabled={remove.isPending}
              onClick={() =>
                remove.mutate(undefined, {
                  onSuccess: () => toast.success("Back on the program's rate"),
                  onError: () =>
                    toast.error("Couldn't remove the custom rate. Try again."),
                })
              }
            >
              Use program rate
            </Button>
          )}
        </div>
      )}
      {editing && (
        <RateForm scope={scope} rule={rule} onDone={() => setEditing(false)} />
      )}
    </div>
  );
}
