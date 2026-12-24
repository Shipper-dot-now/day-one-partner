"use client";

import type { Schemas } from "@dop/api-client";
import { RefreshCwIcon, TriangleAlertIcon, WalletIcon } from "lucide-react";
import { QueryReadError } from "@/components/query-read-error";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useIsOwner } from "@/components/workspace/queries";
import { formatMoney } from "@/lib/money";
import { cn } from "@/lib/utils";
import { AddCard } from "./add-card";
import { dateOf, monthOf, planLine, shortMoney } from "./plan-line";
import { useBilling, useBillingPortal } from "./queries";

type Billing = Schemas["Billing"];

/** Subscriptions that are being paid for, so no "Subscribe" button. */
const SUBSCRIBED = new Set(["active", "trialing", "past_due"]);

/** The plan in a sentence, or why there's none. */
function planSummary(billing: Billing): string {
  if (billing.free) return "This workspace is free: it's never charged.";
  if (billing.plan) return planLine(billing.plan);
  return "Day One Partner is free on this install.";
}

const time = new Intl.DateTimeFormat(undefined, { timeStyle: "short" });
const timeOf = (iso: string) => time.format(new Date(iso));

/** Asks again now: a sale shows as soon as it's recorded. */
function Refresh({ billing }: { billing: ReturnType<typeof useBilling> }) {
  return (
    <Button
      size="sm"
      variant="ghost"
      disabled={billing.isFetching}
      onClick={() => void billing.refetch()}
    >
      <RefreshCwIcon className={cn(billing.isFetching && "animate-spin")} />
      {billing.isFetching ? "Refreshing…" : "Refresh"}
    </Button>
  );
}

function Usage({ billing }: { billing: Billing }) {
  const { plan, usage } = billing;
  if (!plan) return null;
  const used = BigInt(usage?.amount.amount ?? "0");
  const limit = BigInt(plan.freeUpTo.amount);
  const percent = limit > 0n ? Number((used * 100n) / limit) : 100;
  return (
    <div className="space-y-2">
      <p className="text-sm">
        <span className="font-semibold text-lg tabular-nums">
          {formatMoney(usage?.amount ?? { amount: "0", currency: "USD" })}
        </span>{" "}
        <span className="text-muted-foreground">
          {plan.basis === "mrr"
            ? `MRR, free up to ${shortMoney(plan.freeUpTo)}`
            : `of ${formatMoney(plan.freeUpTo)} free this month`}
        </span>
      </p>
      <div
        className="h-2 w-full overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={Math.min(percent, 100)}
        aria-label={plan.basis === "mrr" ? "MRR" : "Free usage this month"}
      >
        <div
          className={
            // Growing past the MRR limit is no fault to show in red.
            billing.overLimit && plan.basis !== "mrr"
              ? "h-full bg-destructive"
              : "h-full bg-primary"
          }
          style={{ width: `${Math.min(percent, 100)}%` }}
        />
      </div>
      {usage && (
        <p className="text-muted-foreground text-xs">
          As of {timeOf(usage.computedAt)}
        </p>
      )}
      {usage && usage.otherCurrencies.length > 0 && (
        <p className="text-muted-foreground text-xs">
          Not counted: {usage.otherCurrencies.map(formatMoney).join(", ")}. Only
          US-dollar revenue counts towards the limit for now.
        </p>
      )}
      {billing.estimatedFee && billing.overLimit && (
        <p className="text-sm">
          Usage fee so far this month:{" "}
          <span className="tabular-nums">
            {formatMoney(billing.estimatedFee)}
          </span>
        </p>
      )}
    </div>
  );
}

function Actions({
  workspaceId,
  billing,
}: {
  workspaceId: string;
  billing: Billing;
}) {
  const manage = useBillingPortal(workspaceId);
  const subscribed = SUBSCRIBED.has(billing.subscription?.status ?? "");
  // Only a flat plan charges as it's subscribed to; the rest save a card.
  const label = billing.plan?.model === "flat" ? "Subscribe" : "Add card";
  return (
    <CardFooter className="flex flex-wrap gap-3">
      {!subscribed && (
        <AddCard workspaceId={workspaceId} returnTo="billing" label={label} />
      )}
      {billing.subscription && (
        <Button
          variant="outline"
          disabled={manage.isPending}
          onClick={() => manage.mutate()}
        >
          {manage.isPending ? "Opening Stripe…" : "Manage billing"}
        </Button>
      )}
    </CardFooter>
  );
}

/** What's coming: a fee, a free start, or terms kept from before. */
function Ahead({
  billing,
  subscribed,
}: {
  billing: Billing;
  subscribed: boolean;
}) {
  const { plan, upcomingFee, freeStartEndsAt } = billing;
  if (!plan) return null;
  const limit = shortMoney(plan.freeUpTo);
  return (
    <>
      {upcomingFee && (
        <Alert>
          <TriangleAlertIcon />
          <AlertTitle>
            We&apos;ll charge {shortMoney(upcomingFee.amount)} on{" "}
            {dateOf(upcomingFee.chargeFrom)}
          </AlertTitle>
          <AlertDescription>
            For {monthOf(upcomingFee.month)}.
            {!subscribed && " Please add a card before then."}
          </AlertDescription>
        </Alert>
      )}
      {freeStartEndsAt && (
        <p className="text-sm">
          Your start is on us: until {dateOf(freeStartEndsAt)}, or your first{" "}
          {limit} of affiliate revenue, whichever comes first.
        </p>
      )}
      {billing.keepsEarlierTerms && plan.basis === "mrr" && (
        <p className="text-muted-foreground text-sm">
          You joined early, so a month is also free when your affiliates bring
          in {limit} or less. A card is optional until then.
        </p>
      )}
    </>
  );
}

/** The workspace's plan with us and this month's usage. */
export function BillingCard({ workspaceId }: { workspaceId: string }) {
  const billing = useBilling(workspaceId);
  const isOwner = useIsOwner(workspaceId);
  if (billing.isError && !billing.data) {
    return (
      <QueryReadError
        subject="billing"
        retry={() => {
          void billing.refetch();
        }}
      />
    );
  }
  if (!billing.data) return <Skeleton className="h-48 w-full" />;
  const data = billing.data;
  const subscribed = SUBSCRIBED.has(data.subscription?.status ?? "");

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <WalletIcon className="size-5 text-muted-foreground" />
          Plan
          {data.subscription && (
            <Badge variant={subscribed ? "default" : "secondary"}>
              {data.subscription.status.replaceAll("_", " ")}
            </Badge>
          )}
        </CardTitle>
        <CardDescription>{planSummary(data)}</CardDescription>
        {data.enabled && (
          <CardAction>
            <Refresh billing={billing} />
          </CardAction>
        )}
      </CardHeader>
      {data.enabled && (
        <CardContent className="space-y-4">
          <Ahead billing={data} subscribed={subscribed} />
          {data.plan?.model === "flat" && data.overLimit && !subscribed && (
            <Alert>
              <TriangleAlertIcon />
              <AlertTitle>You&apos;ve passed the free limit</AlertTitle>
              <AlertDescription>
                Everything keeps working. Subscribe to stay on the plan.
              </AlertDescription>
            </Alert>
          )}
          <Usage billing={data} />
        </CardContent>
      )}
      {data.enabled && isOwner && (
        <Actions workspaceId={workspaceId} billing={data} />
      )}
      {data.enabled && !isOwner && (
        <CardFooter className="text-muted-foreground text-sm">
          Only the workspace owner can change billing.
        </CardFooter>
      )}
    </Card>
  );
}
