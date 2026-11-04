"use client";

import { ApiError, dataOrThrow, type Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { ExternalLinkIcon } from "lucide-react";
import { toast } from "sonner";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { queryKeys } from "./queries";

const KeyForm = z.object({
  apiKey: z
    .string()
    .trim()
    .regex(/^rk_(test|live)_\w+$/, "Paste the key that starts with rk_."),
});

/** What went wrong with a pasted key, in words the person can act on. */
function keyError(error: Error | null, livemode: boolean): string | null {
  if (!(error instanceof ApiError)) {
    return error ? "Couldn't check the key. Try again in a moment." : null;
  }
  const messages: Record<string, string> = {
    not_restricted: "That isn't a restricted key. It starts with rk_.",
    wrong_mode: livemode
      ? "That's a test key; this dashboard needs a live one (rk_live_)."
      : "That's a live key; this dashboard needs a test one (rk_test_).",
    invalid: "Stripe doesn't recognise that key. Copy it again from Stripe.",
    account_in_use:
      "That Stripe account is connected to another workspace. Disconnect it there first.",
    missing_permissions: `The key can't read: ${error.problems.join(", ")}. Edit it in Stripe to allow Read, then paste it again.`,
  };
  return messages[error.message] ?? "Couldn't connect with that key.";
}

/** Connecting with a read-only restricted key the company creates. */
export function StripeKeyForm({
  workspaceId,
  setup,
}: {
  workspaceId: string;
  setup: Schemas["StripeKeySetup"];
}) {
  const queryClient = useQueryClient();
  const connect = useMutation({
    mutationFn: ({ apiKey }: z.infer<typeof KeyForm>) =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/stripe/key", {
          params: { path: { workspaceId } },
          body: { apiKey: apiKey.trim() },
        }),
      ),
    onSuccess: async () => {
      toast.success("Stripe connected");
      await queryClient.invalidateQueries({
        queryKey: queryKeys.stripe(workspaceId),
      });
    },
  });
  const form = useAppForm({
    defaultValues: { apiKey: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: KeyForm },
    onSubmit: ({ value }) => submitWith(connect, value),
  });

  return (
    <div className="space-y-4">
      <ol className="list-decimal space-y-3 pl-5 text-sm">
        <li>
          Create a read-only key in Stripe. The form opens with our name and
          permissions filled in; check each of these is set to <b>Read</b>:
          <ul className="mt-2 grid gap-1 text-muted-foreground sm:grid-cols-2">
            {setup.permissions.map((permission) => (
              <li key={permission.label} title={`To ${permission.why}`}>
                · {permission.label}
              </li>
            ))}
          </ul>
          <Button
            className="mt-3"
            variant="outline"
            size="sm"
            nativeButton={false}
            render={
              <a href={setup.createKeyUrl} target="_blank" rel="noreferrer" />
            }
          >
            Create the key in Stripe
            <ExternalLinkIcon />
          </Button>
        </li>
        <li>Copy the key Stripe shows you and paste it here.</li>
      </ol>
      <form.AppForm>
        <form.Form className="flex flex-col gap-3">
          <FormError error={keyError(connect.error, setup.livemode)} />
          <form.AppField name="apiKey">
            {(field) => (
              <field.TextField
                label="Restricted key"
                type="password"
                autoComplete="off"
                placeholder={setup.livemode ? "rk_live_…" : "rk_test_…"}
              />
            )}
          </form.AppField>
          <div>
            <form.SubmitButton pendingLabel="Checking the key…">
              Connect with key
            </form.SubmitButton>
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
