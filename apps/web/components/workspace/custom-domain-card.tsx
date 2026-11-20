"use client";

import { ApiError, dataOrThrow, type Schemas } from "@dop/api-client";
import { revalidateLogic } from "@tanstack/react-form";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { z } from "zod";
import { SettingsCard } from "@/components/account/settings-card";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { useAppForm } from "@/components/form/use-app-form";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { useCanManage } from "./queries";

type Domain = NonNullable<Schemas["CustomDomain"]>;

const path = "/v1/workspaces/{workspaceId}/custom-domain";
const domainKey = (workspaceId: string) =>
  ["custom-domain", workspaceId] as const;

/** Why a hostname was refused, in the reader's words. */
const REFUSALS: Record<string, string> = {
  invalid: "That isn't a domain name. Use something like partners.acme.com.",
  not_subdomain:
    "Use a subdomain, such as partners.acme.com. A bare domain like acme.com can't point at us.",
  reserved: "That address is ours. Use a subdomain of your own domain.",
  hostname_taken: "Another workspace already uses that domain.",
  already_set: "Remove the current domain before adding another.",
  cloudflare_failed: "We couldn't set that up just now. Try again in a minute.",
  unavailable: "Own domains aren't available here yet.",
};

/** The refusal's message in place of the API's error code. */
function explained(error: Error | null): Error | string | null {
  if (!(error instanceof ApiError)) return error;
  return REFUSALS[error.message] ?? error;
}

const schema = z.object({
  hostname: z
    .string()
    .trim()
    .min(1, "Enter a domain, such as partners.acme.com."),
});

function AddDomain({ workspaceId }: { workspaceId: string }) {
  const queryClient = useQueryClient();
  const add = useMutation({
    mutationFn: ({ hostname }: z.infer<typeof schema>) =>
      dataOrThrow(
        api.PUT(path, {
          params: { path: { workspaceId } },
          body: { hostname: hostname.trim() },
        }),
      ),
    onSuccess: () =>
      queryClient.invalidateQueries({ queryKey: domainKey(workspaceId) }),
  });
  const form = useAppForm({
    defaultValues: { hostname: "" },
    validationLogic: revalidateLogic(),
    validators: { onDynamic: schema },
    onSubmit: ({ value }) => submitWith(add, value),
  });
  return (
    <form.AppForm>
      <form.Form className="flex flex-col items-start gap-5">
        <FormError error={explained(add.error)} />
        <form.AppField name="hostname">
          {(field) => (
            <field.TextField
              label="Your domain"
              placeholder="partners.acme.com"
              autoComplete="off"
            />
          )}
        </form.AppField>
        <form.SubmitButton pendingLabel="Adding…">Add domain</form.SubmitButton>
      </form.Form>
    </form.AppForm>
  );
}

/** The one DNS record the company adds at its domain provider. */
function DnsRecord({ domain, target }: { domain: Domain; target: string }) {
  const record = [
    { label: "Type", value: "CNAME" },
    { label: "Name", value: domain.hostname },
    { label: "Target", value: target },
  ];
  return (
    <dl className="grid gap-3 rounded-lg border bg-muted/50 p-4 text-sm sm:grid-cols-3">
      {record.map((part) => (
        <div key={part.label}>
          <dt className="text-muted-foreground">{part.label}</dt>
          <dd className="break-all font-mono">{part.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function CurrentDomain({
  workspaceId,
  domain,
  target,
}: {
  workspaceId: string;
  domain: Domain;
  target: string | null;
}) {
  const queryClient = useQueryClient();
  const canManage = useCanManage(workspaceId);
  const refresh = () =>
    queryClient.invalidateQueries({ queryKey: domainKey(workspaceId) });
  const check = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST(`${path}/check`, { params: { path: { workspaceId } } }),
      ),
    onSuccess: async (checked) => {
      await refresh();
      if (checked?.status === "active") toast.success("Your domain is live");
      else toast.message("Not live yet. DNS changes can take a while.");
    },
    onError: () => toast.error("Couldn't check the domain. Try again."),
  });
  const remove = useMutation({
    mutationFn: () =>
      dataOrThrow(api.DELETE(path, { params: { path: { workspaceId } } })),
    onSuccess: async () => {
      await refresh();
      toast.success("Domain removed");
    },
    onError: () => toast.error("Couldn't remove the domain. Try again."),
  });
  const live = domain.status === "active";
  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="break-all font-medium">{domain.hostname}</span>
        <Badge variant={live ? "default" : "secondary"}>
          {live ? "Live" : "Waiting for DNS"}
        </Badge>
      </div>
      {live ? (
        <p className="text-muted-foreground text-sm">
          Your sign-up links now use this domain. Affiliates still sign in and
          see their earnings on Day One Partner.
        </p>
      ) : (
        <>
          <p className="text-muted-foreground text-sm">
            Add this record where you manage your domain&apos;s DNS, then check.
            It can take from a few minutes to a few hours to go live.
          </p>
          {target && <DnsRecord domain={domain} target={target} />}
          {domain.problem && (
            <p className="text-destructive text-sm">{domain.problem}</p>
          )}
        </>
      )}
      {canManage && (
        <div className="flex flex-wrap gap-2">
          {!live && (
            <Button
              size="sm"
              disabled={check.isPending}
              onClick={() => check.mutate()}
            >
              {check.isPending ? "Checking…" : "Check now"}
            </Button>
          )}
          <Button
            size="sm"
            variant="outline"
            disabled={remove.isPending}
            onClick={() => remove.mutate()}
          >
            {remove.isPending ? "Removing…" : "Remove domain"}
          </Button>
        </div>
      )}
    </div>
  );
}

/**
 * The company's own domain for its sign-up pages. Hidden where this
 * install has no Cloudflare zone for companies' domains.
 */
export function CustomDomainCard({ workspaceId }: { workspaceId: string }) {
  const canManage = useCanManage(workspaceId);
  const { data } = useQuery({
    queryKey: domainKey(workspaceId),
    queryFn: ({ signal }) =>
      dataOrThrow(api.GET(path, { params: { path: { workspaceId } }, signal })),
  });
  if (!data || (!data.available && !data.domain)) return null;
  if (!data.domain && !canManage) return null;
  return (
    <SettingsCard
      title="Your own domain"
      description="Show your affiliate sign-up page on your own address, such as partners.acme.com, with your company name in place of ours."
    >
      {data.domain ? (
        <CurrentDomain
          workspaceId={workspaceId}
          domain={data.domain}
          target={data.cnameTarget}
        />
      ) : (
        <AddDomain workspaceId={workspaceId} />
      )}
    </SettingsCard>
  );
}
