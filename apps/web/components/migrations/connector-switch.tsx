"use client";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { useConnectorActions } from "./connector-queries";

const confirmation = z.object({
  confirmed: z
    .boolean()
    .refine(
      Boolean,
      "Confirm source commission processing and payouts have stopped.",
    ),
});
export function ConnectorSwitch({
  workspaceId,
  connectorId,
  fingerprint,
  blocked,
}: {
  workspaceId: string;
  connectorId: string;
  fingerprint: string;
  blocked: boolean;
}) {
  const { switchSource } = useConnectorActions(workspaceId, connectorId);
  const form = useAppForm({
    defaultValues: { confirmed: false },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: confirmation },
    onSubmit: () => submitWith(switchSource, fingerprint),
  });
  return (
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
                I have stopped commission processing and payouts in my old
                platform. Existing Stripe subscriptions will keep billing as
                usual.
              </span>
            </label>
          )}
        </form.Field>
        <p className="text-xs text-muted-foreground">
          Switching sets the cutover to now. Import runs in the background; you
          can leave this page. Records that need evidence stay inactive for
          review.
        </p>
        <FormError error={switchSource.error} />
        <form.Subscribe selector={(state) => state.values.confirmed}>
          {(confirmed) => (
            <Button
              type="submit"
              disabled={!confirmed || blocked || switchSource.isPending}
            >
              {switchSource.isPending
                ? "Starting migration…"
                : "Switch to Day 1"}
            </Button>
          )}
        </form.Subscribe>
      </form.Form>
    </form.AppForm>
  );
}
