"use client";
import { revalidateLogic } from "@tanstack/react-form";
import Link from "next/link";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { QueryReadError } from "@/components/query-read-error";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useStripeConnection } from "@/components/workspace/queries";
import { useConnectorCreate } from "../connector-queries";
import { type Source, sources } from "./sources";

const values = z
  .object({
    source: z.enum(["rewardful", "firstpromoter", "tolt", "dub"]),
    apiKey: z.string().trim().min(1, "Paste the key from your old platform."),
    accountId: z.string().trim(),
  })
  .refine(
    (value) => value.source !== "firstpromoter" || Boolean(value.accountId),
    {
      path: ["accountId"],
      message: "Paste the Account ID shown next to your FirstPromoter key.",
    },
  );

/**
 * One field, no submit button: pasting the key starts the import. Typing
 * works too and submits on Enter. FirstPromoter also needs its Account ID.
 */
export function KeyWay({
  workspaceId,
  source,
}: {
  workspaceId: string;
  source: Source;
}) {
  const stripe = useStripeConnection(workspaceId);
  const info = sources[source];
  const mutation = useConnectorCreate(workspaceId);
  const form = useAppForm({
    defaultValues: { source, apiKey: "", accountId: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: values },
    onSubmit: async ({ value }) => {
      try {
        await submitWith(mutation, {
          id: crypto.randomUUID(),
          source,
          apiKey: value.apiKey,
          ...(value.accountId ? { accountId: value.accountId } : {}),
        });
      } finally {
        form.reset({ ...value, apiKey: "" });
      }
    },
  });
  // The pasted text lands after the paste event, so submit on the next tick.
  const submitAfterPaste = () =>
    setTimeout(() => {
      const { apiKey, accountId } = form.state.values;
      if (apiKey.trim() && (source !== "firstpromoter" || accountId.trim()))
        void form.handleSubmit();
    }, 0);
  if (stripe.isPending) return <Skeleton className="h-20" />;
  if (stripe.isError)
    return (
      <QueryReadError
        subject="Stripe connection"
        retry={() => {
          void stripe.refetch();
        }}
      />
    );
  if (stripe.data.connection?.status !== "active")
    return (
      <div className="space-y-3 text-sm">
        <p>
          Connect Stripe before importing. Its account and mode determine where
          records belong.
        </p>
        <Link
          className={buttonVariants({ variant: "outline" })}
          href={`/workspaces/${workspaceId}/settings/stripe`}
        >
          Connect Stripe
        </Link>
      </div>
    );
  return (
    <form.AppForm>
      <form.Form className="space-y-3" autoComplete="off">
        <p className="text-xs text-muted-foreground">
          Stripe {stripe.data.connection.stripeAccountId} ·{" "}
          {stripe.data.connection.livemode ? "Live mode" : "Test mode"}
        </p>
        <form.AppField name="apiKey">
          {(field) => (
            <field.TextField
              type="password"
              autoComplete="new-password"
              label={`Your ${info.name} ${info.keyLabel}`}
              placeholder="Paste to connect, or type and press Enter"
              className="[&_input]:h-11 [&_input]:font-mono"
              disabled={mutation.isPending}
              onPaste={submitAfterPaste}
            />
          )}
        </form.AppField>
        {source === "firstpromoter" && (
          <form.AppField name="accountId">
            {(field) => (
              <field.TextField
                label="Account ID (next to the key)"
                className="[&_input]:h-11 [&_input]:font-mono"
                disabled={mutation.isPending}
                onPaste={submitAfterPaste}
              />
            )}
          </form.AppField>
        )}
        <p className="text-sm text-muted-foreground">
          <a
            href={info.settingsUrl}
            target="_blank"
            rel="noreferrer"
            className="text-primary underline underline-offset-4"
          >
            Open {info.name} settings ↗
          </a>{" "}
          {info.where}
        </p>
        <p className="text-sm text-muted-foreground" role="status">
          {mutation.isPending ? `Connecting to ${info.name}…` : null}
        </p>
        <button type="submit" hidden disabled={mutation.isPending}>
          Review import
        </button>
        <FormError error={mutation.error} />
      </form.Form>
    </form.AppForm>
  );
}
