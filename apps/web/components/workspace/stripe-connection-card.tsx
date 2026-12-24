"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation } from "@tanstack/react-query";
import {
  CheckCircle2Icon,
  CreditCardIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { toast } from "sonner";
import { QueryReadError } from "@/components/query-read-error";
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
import { api } from "@/lib/api";
import { SELF_HOSTED } from "@/lib/self-hosted";
import { DisconnectStripe } from "./disconnect-stripe";
import { useCanManage, useStripeConnection } from "./queries";
import { StripeKeyForm } from "./stripe-key-form";

type StripeConnection = Schemas["StripeConnection"];

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

/**
 * Whether companies are offered the Stripe App. Off until Stripe publishes
 * it (docs/stripe-app.md): before then its install link only works for test
 * accounts. Connections made with it keep working either way. Set at build
 * time: NEXT_PUBLIC_STRIPE_APP_LISTED=true offers it to everyone, and
 * NEXT_PUBLIC_STRIPE_APP_REVIEW_WORKSPACES (comma-separated workspace ids)
 * offers it to the workspaces Stripe's app reviewers sign in to.
 *
 * A self-hosted install runs a prebuilt dashboard, so there its API decides
 * alone (STRIPE_APP_ENABLED).
 */
const STRIPE_APP_LISTED = process.env.NEXT_PUBLIC_STRIPE_APP_LISTED === "true";

const STRIPE_APP_REVIEW_WORKSPACES = new Set(
  (process.env.NEXT_PUBLIC_STRIPE_APP_REVIEW_WORKSPACES ?? "")
    .split(",")
    .map((id) => id.trim())
    .filter(Boolean),
);

export function useOffersStripeApp(workspaceId: string): boolean {
  const { data } = useStripeConnection(workspaceId);
  if (!data?.appEnabled) return false;
  return (
    SELF_HOSTED ||
    STRIPE_APP_LISTED ||
    STRIPE_APP_REVIEW_WORKSPACES.has(workspaceId)
  );
}

const methodLabels: Record<StripeConnection["method"], string> = {
  app: "Stripe App",
  restricted_key: "Restricted key",
};

function ConnectionDetails({ connection }: { connection: StripeConnection }) {
  const details = [
    { label: "Account", value: connection.stripeAccountId, mono: true },
    { label: "Mode", value: connection.livemode ? "Live" : "Test" },
    { label: "Connected with", value: methodLabels[connection.method] },
    {
      label: "Since",
      value: dateFormat.format(new Date(connection.connectedAt)),
    },
  ];
  return (
    <dl className="grid gap-3 text-sm sm:grid-cols-4">
      {details.map((detail) => (
        <div key={detail.label}>
          <dt className="text-muted-foreground">{detail.label}</dt>
          <dd className={detail.mono ? "font-mono" : undefined}>
            {detail.value}
          </dd>
        </div>
      ))}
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

const revocations: Record<
  NonNullable<StripeConnection["revocationReason"]>,
  { title: string; detail: string }
> = {
  disconnected: {
    title: "Stripe was disconnected",
    detail: "New sales aren't being tracked. Connect again to resume.",
  },
  uninstalled: {
    title: "The app was removed from Stripe",
    detail: "New sales aren't being tracked. Connect again to resume.",
  },
  key_rejected: {
    title: "Stripe stopped accepting the key",
    detail:
      "It was probably deleted or rolled in Stripe. Paste a new key to resume tracking.",
  },
  token_rejected: {
    title: "Stripe stopped accepting the app's access",
    detail: "New sales aren't being tracked. Connect again to resume.",
  },
};

function Revoked({ connection }: { connection: StripeConnection }) {
  const { title, detail } =
    revocations[connection.revocationReason ?? "disconnected"];
  return (
    <Alert variant="destructive">
      <TriangleAlertIcon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{detail}</AlertDescription>
    </Alert>
  );
}

/** The one-click option: install our Stripe App. */
function AppOption({ workspaceId }: { workspaceId: string }) {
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
  return (
    <section className="space-y-2">
      <h3 className="font-medium text-sm">Install the Stripe App</h3>
      <p className="text-muted-foreground text-sm">
        One click: approve read-only access in Stripe and you&apos;re done.
      </p>
      <Button onClick={() => connect.mutate()} disabled={connect.isPending}>
        {connect.isPending ? "Opening Stripe…" : "Install the app"}
      </Button>
    </section>
  );
}

function ConnectOptions({
  workspaceId,
  setup,
}: {
  workspaceId: string;
  setup: Schemas["StripeKeySetup"];
}) {
  const offersStripeApp = useOffersStripeApp(workspaceId);
  if (!offersStripeApp) {
    return (
      <section className="space-y-2 border-t pt-6">
        <h3 className="font-medium text-sm">Paste a restricted key</h3>
        <StripeKeyForm workspaceId={workspaceId} setup={setup} />
      </section>
    );
  }
  return (
    <div className="grid gap-6 border-t pt-6 lg:grid-cols-[1fr_auto_1.4fr]">
      <AppOption workspaceId={workspaceId} />
      <div className="flex items-center gap-3 text-muted-foreground text-xs lg:flex-col">
        <span className="h-px flex-1 bg-border lg:h-auto lg:w-px" />
        or
        <span className="h-px flex-1 bg-border lg:h-auto lg:w-px" />
      </div>
      <section className="space-y-2">
        <h3 className="font-medium text-sm">Paste a restricted key</h3>
        <StripeKeyForm workspaceId={workspaceId} setup={setup} />
      </section>
    </div>
  );
}

export function StripeConnectionCard({ workspaceId }: { workspaceId: string }) {
  const { data, isPending, isError, refetch } =
    useStripeConnection(workspaceId);
  const canManage = useCanManage(workspaceId);

  if (isError && !data) {
    return (
      <QueryReadError
        subject="the Stripe connection"
        retry={() => {
          void refetch();
        }}
      />
    );
  }
  if (isPending || !data) return <Skeleton className="h-52 w-full" />;
  const { connection, keySetup } = data;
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
        <StatusBadge connection={connection} />
        {connection && <ConnectionDetails connection={connection} />}
        {connection?.status === "revoked" && (
          <Revoked connection={connection} />
        )}
        {canManage && !active && (
          <ConnectOptions workspaceId={workspaceId} setup={keySetup} />
        )}
      </CardContent>
      {canManage && connection && active && (
        <CardFooter>
          <DisconnectStripe
            workspaceId={workspaceId}
            method={connection.method}
          />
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
