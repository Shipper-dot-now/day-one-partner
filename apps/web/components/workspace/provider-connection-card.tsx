"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import {
  CheckCircle2Icon,
  CreditCardIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { QueryReadError } from "@/components/query-read-error";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { api } from "@/lib/api";
import { PROVIDER_NAMES, ProviderKeyForm } from "./provider-key-form";
import {
  type PaymentProvider,
  queryKeys,
  useCanManage,
  useProviderConnection,
} from "./queries";

type Connection = NonNullable<Schemas["PaymentProviderConnection"]>;

const dateFormat = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
});

/** Where to delete the key in each provider, once we've let go of it. */
const cleanUp = {
  paddle:
    "Also revoke the key in Paddle under Developer tools → Authentication.",
  polar: "Also delete the token in Polar under Settings → Access Tokens.",
};

function Details({ connection }: { connection: Connection }) {
  const details = [
    { label: "Account", value: connection.accountName ?? connection.accountId },
    { label: "Mode", value: connection.livemode ? "Live" : "Sandbox" },
    {
      label: "Since",
      value: dateFormat.format(new Date(connection.connectedAt)),
    },
  ];
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-3">
      {details.map((detail) => (
        <div key={detail.label}>
          <dt className="text-muted-foreground">{detail.label}</dt>
          <dd className="break-all">{detail.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Disconnect({
  workspaceId,
  provider,
}: {
  workspaceId: string;
  provider: PaymentProvider;
}) {
  const [open, setOpen] = useState(false);
  const name = PROVIDER_NAMES[provider];
  const queryClient = useQueryClient();
  const disconnect = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.DELETE(
          "/v1/workspaces/{workspaceId}/payment-providers/{provider}",
          {
            params: { path: { workspaceId, provider } },
          },
        ),
      ),
    onSuccess: async () => {
      setOpen(false);
      toast.success(`${name} disconnected`);
      await queryClient.invalidateQueries({
        queryKey: queryKeys.provider(workspaceId, provider),
      });
    },
    onError: () => toast.error(`Couldn't disconnect ${name}. Try again.`),
  });
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger render={<Button variant="outline" size="sm" />}>
        Disconnect
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>Disconnect {name}?</AlertDialogTitle>
          <AlertDialogDescription>
            New sales stop being tracked. We remove our webhook from your {name}{" "}
            account and delete our copy of your key. Commissions already
            recorded stay. {cleanUp[provider]}
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Keep connected</AlertDialogCancel>
          <AlertDialogAction
            variant="destructive"
            disabled={disconnect.isPending}
            onClick={() => disconnect.mutate()}
          >
            {disconnect.isPending ? "Disconnecting…" : "Disconnect"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

function Status({ connection }: { connection: Connection | null }) {
  if (connection?.status === "active")
    return (
      <Badge>
        <CheckCircle2Icon />
        Connected
      </Badge>
    );
  if (connection?.status === "revoked")
    return <Badge variant="destructive">Disconnected</Badge>;
  return <Badge variant="secondary">Not connected</Badge>;
}

/** A workspace's Paddle or Polar account: connect, see, disconnect. */
export function ProviderConnectionCard({
  workspaceId,
  provider,
  description,
}: {
  workspaceId: string;
  provider: PaymentProvider;
  description: string;
}) {
  const { data, isPending, isError, refetch } = useProviderConnection(
    workspaceId,
    provider,
  );
  const canManage = useCanManage(workspaceId);
  const name = PROVIDER_NAMES[provider];
  if (isError && !data)
    return (
      <QueryReadError
        subject={`the ${name} connection`}
        retry={() => void refetch()}
      />
    );
  if (isPending || !data) return <Skeleton className="h-40 w-full" />;
  const { connection, setup } = data;
  const active = connection?.status === "active";
  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CreditCardIcon className="size-5 text-muted-foreground" />
          {name}
        </CardTitle>
        <CardDescription>{description}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <Status connection={connection} />
        {connection && <Details connection={connection} />}
        {connection?.revocationReason === "key_rejected" && (
          <Alert variant="destructive">
            <TriangleAlertIcon />
            <AlertTitle>{name} stopped accepting the key</AlertTitle>
            <AlertDescription>
              It may have expired or been revoked. Paste a new key to resume
              tracking.
            </AlertDescription>
          </Alert>
        )}
        {canManage && !active && (
          <div className="border-t pt-6">
            <ProviderKeyForm workspaceId={workspaceId} setup={setup} />
          </div>
        )}
      </CardContent>
      {canManage && active && (
        <CardFooter>
          <Disconnect workspaceId={workspaceId} provider={provider} />
        </CardFooter>
      )}
      {!canManage && !active && (
        <CardFooter className="text-muted-foreground text-sm">
          Ask an owner or admin to connect {name}.
        </CardFooter>
      )}
    </Card>
  );
}
