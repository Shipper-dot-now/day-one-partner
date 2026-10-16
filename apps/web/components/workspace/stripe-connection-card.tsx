"use client";

import { dataOrThrow } from "@dop/api-client";
import { useMutation } from "@tanstack/react-query";
import {
  CheckCircle2Icon,
  CreditCardIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { toast } from "sonner";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { api, type StripeConnection } from "@/lib/api";
import { useCanManage, useStripeConnection } from "./queries";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function ConnectionDetails({ connection }: { connection: StripeConnection }) {
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-3">
      <div>
        <dt className="text-muted-foreground">Account</dt>
        <dd className="font-mono">{connection.stripeAccountId}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Mode</dt>
        <dd>{connection.livemode ? "Live" : "Test"}</dd>
      </div>
      <div>
        <dt className="text-muted-foreground">Connected</dt>
        <dd>{dateFormat.format(new Date(connection.connectedAt))}</dd>
      </div>
    </dl>
  );
}

function StatusBadge({ connection }: { connection: StripeConnection | null }) {
  if (connection?.status === "active") {
    return (
      <Badge>
        <CheckCircle2Icon />
        Connected
      </Badge>
    );
  }
  if (connection?.status === "revoked")
    return <Badge variant="destructive">Disconnected</Badge>;
  return <Badge variant="secondary">Not connected</Badge>;
}

function connectLabel(
  pending: boolean,
  connection: StripeConnection | null | undefined,
) {
  if (pending) return "Opening Stripe…";
  return connection ? "Reconnect Stripe" : "Connect Stripe";
}

export function StripeConnectionCard({ workspaceId }: { workspaceId: string }) {
  const { data: connection, isPending } = useStripeConnection(workspaceId);
  const canManage = useCanManage(workspaceId);
  const connect = useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/stripe/connect", {
          params: { path: { workspaceId } },
        }),
      ),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: () =>
      toast.error("Couldn't start the Stripe connection. Try again."),
  });

  if (isPending) return <Skeleton className="h-52 w-full" />;
  const active = connection?.status === "active";

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <CreditCardIcon className="size-5 text-muted-foreground" />
          Stripe
        </CardTitle>
        <CardDescription>
          We read payments, refunds and subscriptions to attribute sales and
          calculate commissions. We never move money or change your billing.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-4">
        <StatusBadge connection={connection ?? null} />
        {connection && <ConnectionDetails connection={connection} />}
        {connection?.status === "revoked" && (
          <Alert variant="destructive">
            <TriangleAlertIcon />
            <AlertTitle>The app was removed from Stripe</AlertTitle>
            <AlertDescription>
              Sales aren&apos;t being tracked. Reconnect to resume.
            </AlertDescription>
          </Alert>
        )}
      </CardContent>
      {canManage && !active && (
        <CardFooter>
          <Button onClick={() => connect.mutate()} disabled={connect.isPending}>
            {connectLabel(connect.isPending, connection)}
          </Button>
        </CardFooter>
      )}
      {!canManage && !active && (
        <CardFooter className="text-muted-foreground text-sm">
          Ask an owner or admin to connect Stripe.
        </CardFooter>
      )}
    </Card>
  );
}
