"use client";
import { revalidateLogic } from "@tanstack/react-form";
import { z } from "zod";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Button } from "@/components/ui/button";
import { ConnectorAgent } from "./connector-agent";
import { useConnectorCreate } from "./connector-queries";
import { sourceOptions } from "./values";

const values = z
  .object({
    source: z.enum(["rewardful", "firstpromoter", "tolt", "dub"]),
    apiKey: z.string().trim().min(1, "Enter the source API key."),
    accountId: z.string().trim(),
  })
  .refine(
    (value) => value.source !== "firstpromoter" || Boolean(value.accountId),
    {
      path: ["accountId"],
      message: "Enter the Account ID shown beside your FirstPromoter API key.",
    },
  );
const credentials = {
  rewardful: {
    label: "API secret",
    help: "Find your API secret in Rewardful's Company settings.",
    url: "https://app.getrewardful.com/company/edit",
  },
  firstpromoter: {
    label: "API key",
    help: "In FirstPromoter, open Settings → Integrations → Manage API Keys. Copy the API key and Account ID.",
    url: "https://docs.firstpromoter.com/api-reference-v2/api-admin/authentication",
  },
  tolt: {
    label: "API key",
    help: "In Tolt, open Settings → Integrations → Tolt API. Use the secret API key.",
    url: "https://docs.tolt.com/api-reference/authentication",
  },
  dub: {
    label: "Workspace API key",
    help: "In Dub, create a workspace API key with read access to your partner program and migration records.",
    url: "https://dub.co/docs/api-reference/introduction",
  },
};
export function ConnectorForm({ workspaceId }: { workspaceId: string }) {
  const mutation = useConnectorCreate(workspaceId);
  const form = useAppForm({
    defaultValues: {
      source: "rewardful" as z.infer<typeof values>["source"],
      apiKey: "",
      accountId: "",
    },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: values },
    onSubmit: async ({ value }) => {
      try {
        await submitWith(mutation, {
          id: crypto.randomUUID(),
          source: value.source,
          apiKey: value.apiKey,
          ...(value.accountId ? { accountId: value.accountId } : {}),
        });
      } finally {
        form.reset({ ...value, apiKey: "" });
      }
    },
    listeners: {
      onChange: ({ fieldApi }) => {
        if (fieldApi.name !== "source") return;
        form.setFieldValue("apiKey", "");
        form.setFieldValue("accountId", "");
      },
    },
  });
  return (
    <section
      className="space-y-5 rounded-xl border bg-card p-5 md:p-7"
      aria-label="Connect migration source"
    >
      <div>
        <h2 className="font-semibold">Bring your affiliate program with you</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Connect your current platform. We’ll find your promoters, customers
          and unpaid commissions for you to review before switching.
        </p>
      </div>
      <form.AppForm>
        <form.Form className="space-y-5" autoComplete="off">
          <form.AppField name="source">
            {(field) => (
              <field.SelectField
                label="Current platform"
                options={sourceOptions}
              />
            )}
          </form.AppField>
          <form.Subscribe selector={(state) => state.values.source}>
            {(source) => (
              <>
                <form.AppField name="apiKey">
                  {(field) => (
                    <field.TextField
                      type="password"
                      autoComplete="new-password"
                      label={credentials[source].label}
                      description={credentials[source].help}
                    />
                  )}
                </form.AppField>
                {source === "firstpromoter" && (
                  <form.AppField name="accountId">
                    {(field) => (
                      <field.TextField
                        label="FirstPromoter Account ID"
                        autoComplete="off"
                      />
                    )}
                  </form.AppField>
                )}
                <a
                  href={credentials[source].url}
                  target="_blank"
                  rel="noreferrer"
                  className="text-sm underline underline-offset-4"
                >
                  Where to find credentials
                </a>
              </>
            )}
          </form.Subscribe>
          <FormError error={mutation.error} />
          <p className="text-xs text-muted-foreground">
            Credentials are encrypted on the server and deleted after
            processing. Connecting only reads your source account.
          </p>
          <Button type="submit" disabled={mutation.isPending}>
            {mutation.isPending ? "Connecting…" : "Connect and review"}
          </Button>
        </form.Form>
      </form.AppForm>
      <ConnectorAgent />
    </section>
  );
}
