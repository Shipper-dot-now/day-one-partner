"use client";

import type { Schemas } from "@dop/api-client";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { ConfirmAction } from "@/components/confirm-action";
import { QueryReadError } from "@/components/query-read-error";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanManage } from "@/components/workspace/queries";
import { formatMoney } from "@/lib/money";
import {
  useFinishManagedSetup,
  useManagedPayouts,
  useStartManagedSetup,
  useTurnOffManaged,
} from "./managed-queries";

type Terms = Schemas["ManagedPayoutTerms"];

/** "3% per payout (at least $1.00)". */
function feeText(terms: Terms) {
  const percent = `${terms.feeBasisPoints / 100}%`;
  const minimums = terms.minimumFees.map((fee) => formatMoney(fee));
  return minimums.length
    ? `${percent} per payout (at least ${minimums.join(" or ")})`
    : `${percent} per payout`;
}

/**
 * Back from the payment page with ?managed_setup=<session>: finishes the
 * setup once, then drops the parameter so a reload doesn't repeat it.
 */
function useFinishOnReturn(workspaceId: string) {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const finish = useFinishManagedSetup(workspaceId);
  const started = useRef(false);
  const sessionId = params.get("managed_setup");
  useEffect(() => {
    if (!sessionId || started.current) return;
    started.current = true;
    finish.mutate(sessionId, {
      onSettled: () => router.replace(pathname),
    });
  }, [sessionId, finish, router, pathname]);
  return finish;
}

function ManagedBody({
  workspaceId,
  managed,
}: {
  workspaceId: string;
  managed: Schemas["ManagedPayouts"];
}) {
  const canManage = useCanManage(workspaceId);
  const start = useStartManagedSetup(workspaceId);
  const off = useTurnOffManaged(workspaceId);
  const finish = useFinishOnReturn(workspaceId);
  const { terms, account } = managed;
  if (!managed.available || !terms)
    return (
      <p className="text-muted-foreground text-sm">
        Managed payouts are part of the hosted version of Day 1 Partner. Here,
        pay promoters with PayPal or Wise files, or send through your own
        PayPal.
      </p>
    );
  const on = account?.status === "active";
  return (
    <div className="space-y-3 text-sm">
      <p>
        We pay your promoters for you, by bank transfer in{" "}
        {terms.countries.length} countries, and collect their W-9 or W-8 tax
        forms first. You&apos;re charged the payouts plus {feeText(terms)}, in{" "}
        {terms.currencies.join(", ")}, when you send them. Promoters who set it
        up are paid this way; everyone else stays on PayPal or Wise.
      </p>
      {on && account && (
        <p className="text-muted-foreground">
          Charged to {account.accountName ?? "your saved payment method"}.
        </p>
      )}
      {canManage && (
        <div className="flex flex-wrap gap-2">
          <Button
            variant={on ? "outline" : "default"}
            disabled={start.isPending || finish.isPending}
            onClick={() => start.mutate()}
          >
            {on ? "Change payment method" : "Turn on managed payouts"}
          </Button>
          {on && (
            <ConfirmAction
              label="Turn off"
              variant="ghost"
              title="Turn off managed payouts?"
              description="Promoters set up for them are then paid by PayPal or Wise, if they gave those. Payouts already being sent finish first."
              confirmLabel="Turn off"
              pending={off.isPending}
              onConfirm={(close) => off.mutate(undefined, { onSuccess: close })}
            />
          )}
        </div>
      )}
    </div>
  );
}

function ManagedContent({
  workspaceId,
  managed,
}: {
  workspaceId: string;
  managed: ReturnType<typeof useManagedPayouts>;
}) {
  if (managed.data)
    return <ManagedBody workspaceId={workspaceId} managed={managed.data} />;
  if (managed.isError)
    return (
      <QueryReadError
        subject="managed payouts"
        retry={() => void managed.refetch()}
      />
    );
  return <Skeleton className="h-24 w-full" />;
}

/** Managed payouts: we pay promoters for the company, tax forms included. */
export function ManagedPayoutsCard({ workspaceId }: { workspaceId: string }) {
  const managed = useManagedPayouts(workspaceId);
  const on =
    managed.data?.available === true &&
    managed.data.account?.status === "active";
  return (
    <Card>
      <CardHeader>
        <CardTitle>Managed payouts</CardTitle>
        <CardDescription>
          Pay promoters in any of our countries without a PayPal or Wise account
          of your own.
        </CardDescription>
        {managed.data?.available && (
          <CardAction>
            <Badge variant={on ? "default" : "secondary"}>
              {on ? "On" : "Off"}
            </Badge>
          </CardAction>
        )}
      </CardHeader>
      <CardContent>
        <ManagedContent workspaceId={workspaceId} managed={managed} />
      </CardContent>
    </Card>
  );
}
