"use client";
import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { useMigrationCommit } from "./queries";
import { MigrationTrackingParameter } from "./tracking-parameter";

const confirmation = z.object({
  confirmed: z
    .boolean()
    .refine(Boolean, "Confirm that these records are ready to import."),
});
export function MigrationPreview({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: Schemas["MigrationImportStatus"];
}) {
  const commit = useMigrationCommit(workspaceId);
  const form = useAppForm({
    defaultValues: { confirmed: false },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: confirmation },
    onSubmit: () => submitWith(commit, item),
  });
  const { summary } = item;
  return (
    <section className="space-y-4" aria-label="Import preview">
      <h2 className="font-semibold">Review import</h2>
      <p>
        {summary.promoters} affiliates, {summary.customers} customers,{" "}
        {summary.balances} opening balances. {summary.skipped} records already
        imported.
      </p>
      {item.configuration.customerImportMode === "profiles" &&
        summary.customers > 0 && (
          <p className="text-sm">
            Customers will be saved for review. Billing verification and
            commission activation are separate steps.
          </p>
        )}
      {summary.totals.map((total) => (
        <p key={total.currency}>
          {total.currency}: {total.amount} minor units to add.
        </p>
      ))}
      <MigrationTrackingParameter parameters={summary.trackingParameters} />
      <form.AppForm>
        <form.Form className="space-y-4">
          <form.Field name="confirmed">
            {(field) => (
              <label className="flex items-start gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={field.state.value}
                  onBlur={field.handleBlur}
                  onChange={(event) => field.handleChange(event.target.checked)}
                />
                <span>
                  {item.configuration.customerImportMode === "profiles" &&
                  !summary.balances
                    ? "I checked the source records, account label and destination program. Customer billing and commission attribution still need separate review."
                    : "I checked these records, matched the Stripe account and mode, and stopped payouts and commission processing in the old platform at the cutover time."}
                </span>
              </label>
            )}
          </form.Field>
          <p className="text-muted-foreground text-sm">
            The worker saves records in batches. If a later batch fails,
            completed batches remain saved and Retry continues from that point.
          </p>
          <FormError error={commit.error} />
          <form.Subscribe selector={(state) => state.values.confirmed}>
            {(confirmed) => (
              <Button
                type="submit"
                disabled={!confirmed || commit.isPending || commit.isSuccess}
              >
                {commit.isPending ? "Queueing import…" : "Import records"}
              </Button>
            )}
          </form.Subscribe>
        </form.Form>
      </form.AppForm>
    </section>
  );
}
