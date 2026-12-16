"use client";
import type { Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useState } from "react";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { useConnectorRefresh } from "../connector-queries";
import { sources } from "./sources";

type Connector = Schemas["MigrationConnectorStatus"];

const values = z
  .object({
    firstpromoter: z.boolean(),
    apiKey: z.string().trim().min(1, "Paste the key from your old platform."),
    accountId: z.string().trim(),
  })
  .refine((value) => !value.firstpromoter || Boolean(value.accountId), {
    path: ["accountId"],
    message: "Paste the Account ID shown next to your FirstPromoter key.",
  });

/**
 * Reads the old platform again after the switch: new affiliates and
 * customers come in, and balances held back are tried again, unless its
 * payouts are confirmed off (then balances stay as they are). The key is
 * asked for again because it was deleted when the import finished.
 * Nothing moves until the updated totals are reviewed and applied.
 */
export function RefreshSource({
  workspaceId,
  connector,
}: {
  workspaceId: string;
  connector: Connector;
}) {
  const info = sources[connector.source];
  const firstpromoter = connector.source === "firstpromoter";
  const [open, setOpen] = useState(false);
  const refresh = useConnectorRefresh(workspaceId, connector.id);
  const form = useAppForm({
    defaultValues: { firstpromoter, apiKey: "", accountId: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: values },
    onSubmit: ({ value }) =>
      submitWith(refresh, {
        apiKey: value.apiKey,
        ...(value.accountId ? { accountId: value.accountId } : {}),
      }),
  });
  return (
    <div className="space-y-3 rounded-xl border bg-card p-5">
      <h3 className="font-semibold">Read {info.name} again</h3>
      <p className="text-sm text-muted-foreground">
        {connector.sourceStoppedAt
          ? `Bring in affiliates and customers who joined since the import, and codes they've added. Payouts are off in ${info.name}, so balances stay as they are.`
          : "Bring in affiliates and customers who joined since the import, and try the balances that were held back again."}{" "}
        Your switch date stays the same, and nothing changes until you review
        the new totals.
      </p>
      {open ? (
        <form.AppForm>
          <form.Form className="space-y-3" autoComplete="off">
            <FormError error={refresh.error} />
            <form.AppField name="apiKey">
              {(field) => (
                <field.TextField
                  type="password"
                  autoComplete="new-password"
                  label={`Your ${info.name} ${info.keyLabel}`}
                  description="We deleted it when the import finished, so paste it again."
                />
              )}
            </form.AppField>
            {firstpromoter && (
              <form.AppField name="accountId">
                {(field) => (
                  <field.TextField label="Account ID (next to the key)" />
                )}
              </form.AppField>
            )}
            <form.SubmitButton pendingLabel="Starting…">
              Read {info.name} again
            </form.SubmitButton>
          </form.Form>
        </form.AppForm>
      ) : (
        <Button type="button" variant="outline" onClick={() => setOpen(true)}>
          Read {info.name} again
        </Button>
      )}
    </div>
  );
}
