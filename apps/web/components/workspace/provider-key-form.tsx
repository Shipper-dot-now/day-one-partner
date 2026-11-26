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
import { type PaymentProvider, queryKeys } from "./queries";

export const PROVIDER_NAMES = { paddle: "Paddle", polar: "Polar" } as const;

/** What each provider calls the key, and how to make one. */
const KEYS = {
  paddle: {
    label: "API key",
    placeholder: (livemode: boolean) =>
      livemode ? "pdl_live_apikey_…" : "pdl_sdbx_apikey_…",
    pattern: /^pdl_(live|sdbx)_apikey_\S+$/,
    hint: "Paste the key that starts with pdl_.",
    steps:
      "In Paddle, open Developer tools → Authentication and create an API key with these permissions:",
    button: "Create the key in Paddle",
  },
  polar: {
    label: "Organization access token",
    placeholder: () => "polar_oat_…",
    pattern: /^polar_oat_\S+$/,
    hint: "Paste the token that starts with polar_oat_.",
    steps:
      "In Polar, open Settings → Access Tokens and create a token with these scopes:",
    button: "Create the token in Polar",
  },
};

/** What went wrong with a pasted key, in words the person can act on. */
function keyError(
  error: Error | null,
  input: { provider: PaymentProvider; livemode: boolean },
): string | null {
  if (!(error instanceof ApiError)) {
    return error ? "Couldn't check the key. Try again in a moment." : null;
  }
  const name = PROVIDER_NAMES[input.provider];
  const otherSite = input.livemode ? "sandbox" : "live";
  const messages: Record<string, string> = {
    invalid_key:
      input.provider === "paddle"
        ? "That isn't a Paddle API key (keys made before May 2025 can't be used; create a new one)."
        : "That isn't a Polar organization access token.",
    wrong_mode: input.livemode
      ? "That's a sandbox key; this dashboard needs a live one."
      : "That's a live key; this dashboard needs a sandbox one.",
    key_refused: `${name} didn't accept that key. Check you copied all of it, and that it isn't from ${name}'s ${otherSite} site.`,
    account_in_use: `That ${name} account is connected to another workspace. Disconnect it there first.`,
    missing_permissions: `The key is missing: ${error.problems.join(", ")}. Add ${error.problems.length === 1 ? "it" : "them"} in ${name}, then paste the key again.`,
    webhook_failed: `${name} wouldn't let us add our webhook. Try again in a moment.`,
  };
  return messages[error.message] ?? "Couldn't connect with that key.";
}

/** Connecting Paddle or Polar with a key the company creates. */
export function ProviderKeyForm({
  workspaceId,
  setup,
}: {
  workspaceId: string;
  setup: Schemas["PaymentProviderSetup"];
}) {
  const { provider, livemode } = setup;
  const key = KEYS[provider];
  const KeyForm = z.object({
    apiKey: z.string().trim().regex(key.pattern, key.hint),
  });
  const queryClient = useQueryClient();
  const connect = useMutation({
    mutationFn: ({ apiKey }: z.infer<typeof KeyForm>) =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/payment-providers/{provider}", {
          params: { path: { workspaceId, provider } },
          body: { apiKey: apiKey.trim() },
        }),
      ),
    onSuccess: async () => {
      toast.success(`${PROVIDER_NAMES[provider]} connected`);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.provider(workspaceId, provider),
      });
      await queryClient.invalidateQueries({
        queryKey: queryKeys.setupCheck(workspaceId),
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
          {key.steps}
          <ul className="mt-2 grid gap-1 font-mono text-muted-foreground text-xs sm:grid-cols-2">
            {setup.permissions.map((permission) => (
              <li key={permission}>· {permission}</li>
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
            {key.button}
            <ExternalLinkIcon />
          </Button>
        </li>
        <li>
          Paste it here. We add our webhook to your account, so sales reach us
          as they happen.
        </li>
      </ol>
      <form.AppForm>
        <form.Form className="flex flex-col gap-3">
          <FormError error={keyError(connect.error, { provider, livemode })} />
          <form.AppField name="apiKey">
            {(field) => (
              <field.TextField
                label={key.label}
                type="password"
                autoComplete="off"
                placeholder={key.placeholder(livemode)}
              />
            )}
          </form.AppField>
          <div>
            <form.SubmitButton pendingLabel="Checking the key…">
              Connect {PROVIDER_NAMES[provider]}
            </form.SubmitButton>
          </div>
        </form.Form>
      </form.AppForm>
    </div>
  );
}
