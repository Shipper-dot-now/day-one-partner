"use client";

import type { Schemas } from "@dop/api-client";
import {
  CreditCardIcon,
  LoaderCircleIcon,
  LockIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useRef } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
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
import { useIsOwner } from "@/components/workspace/queries";
import { formatMoney } from "@/lib/money";
import { AddCard } from "./add-card";
import { dateOf, firstCardLine, monthOf } from "./plan-line";
import { useBilling, useBillingPortal, useConfirmCheckout } from "./queries";

type Billing = Schemas["Billing"];
type Standing = NonNullable<Billing["standing"]>;

/** What's wrong, as a heading. */
function problemTitle(standing: Standing): string {
  if (standing.problem === "card_required") return "Add your card to start";
  const due =
    standing.fee && standing.month
      ? `${formatMoney(standing.fee)} for ${monthOf(standing.month)}`
      : null;
  if (standing.problem === "fee_unpaid" && due) {
    return `${due} didn't go through`;
  }
  if (standing.problem === "payment_failed") {
    return "Your payment didn't go through";
  }
  return due
    ? `${due} is due: add a card to pay it`
    : "There's no card on file";
}

/** What happens next, by how far the problem has gone. */
function nextSteps(standing: Standing, billing: Billing): string {
  if (standing.problem === "card_required") return firstCardLine(billing.plan);
  if (standing.stage === "warning") {
    return `Everything works until ${dateOf(standing.locksAt)}. After that, the dashboard locks until it's sorted.`;
  }
  if (standing.stage === "locked") {
    return `The dashboard is locked. Your affiliate links keep tracking until ${dateOf(standing.pausesAt)}; after that, new sales are held until you pay.`;
  }
  return "Affiliate tracking is paused: new sales are held. Pay, and every held sale is credited in order. Nothing is lost.";
}

function OwnerActions({
  workspaceId,
  standing,
}: {
  workspaceId: string;
  standing: Standing;
}) {
  // Someone switching tools comes back to the page they were on.
  const page = usePathname().endsWith("/migrations")
    ? "migrations"
    : "workspace";
  const manage = useBillingPortal(workspaceId);
  if (
    standing.problem === "card_needed" ||
    standing.problem === "card_required"
  ) {
    return <AddCard workspaceId={workspaceId} returnTo={page} />;
  }
  return (
    <>
      {standing.payUrl && standing.fee && (
        <Button nativeButton={false} render={<a href={standing.payUrl} />}>
          Pay {formatMoney(standing.fee)}
        </Button>
      )}
      <Button
        variant={standing.payUrl ? "outline" : "default"}
        disabled={manage.isPending}
        onClick={() => manage.mutate()}
      >
        {manage.isPending ? "Opening Stripe…" : "Update card"}
      </Button>
    </>
  );
}

function Actions({
  workspaceId,
  standing,
}: {
  workspaceId: string;
  standing: Standing;
}) {
  const isOwner = useIsOwner(workspaceId);
  if (isOwner) {
    return <OwnerActions workspaceId={workspaceId} standing={standing} />;
  }
  return (
    <p className="text-muted-foreground text-sm">
      Only the workspace owner can sort out billing.
    </p>
  );
}

/** During the week's grace: everything works, and the owner is told. */
function WarningBanner({
  workspaceId,
  billing,
  standing,
}: {
  workspaceId: string;
  billing: Billing;
  standing: Standing;
}) {
  return (
    <Alert variant="destructive">
      <TriangleAlertIcon />
      <AlertTitle>{problemTitle(standing)}</AlertTitle>
      <AlertDescription className="space-y-3">
        <p>{nextSteps(standing, billing)}</p>
        <div className="flex flex-wrap gap-3">
          <Actions workspaceId={workspaceId} standing={standing} />
        </div>
      </AlertDescription>
    </Alert>
  );
}

function LockScreen({
  workspaceId,
  billing,
  standing,
  confirming,
}: {
  workspaceId: string;
  billing: Billing;
  standing: Standing;
  confirming: boolean;
}) {
  const Icon = standing.problem === "card_required" ? CreditCardIcon : LockIcon;
  return (
    <Card className="mx-auto w-full max-w-lg">
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <Icon className="size-5 text-muted-foreground" />
          {confirming
            ? "Confirming your card with Stripe…"
            : problemTitle(standing)}
        </CardTitle>
        <CardDescription>{nextSteps(standing, billing)}</CardDescription>
      </CardHeader>
      {confirming && (
        <CardContent className="text-muted-foreground text-sm">
          <p className="flex items-center gap-2">
            <LoaderCircleIcon className="size-4 animate-spin" />
            This takes a second.
          </p>
        </CardContent>
      )}
      <CardFooter className="flex flex-wrap gap-3">
        <Actions workspaceId={workspaceId} standing={standing} />
      </CardFooter>
    </Card>
  );
}

/**
 * Back from Checkout (`?checkout=cs_…`), records the new card once, then
 * drops the session from the address. True while that's happening.
 */
function useCheckoutReturn(workspaceId: string): boolean {
  const router = useRouter();
  const pathname = usePathname();
  const sessionId = useSearchParams().get("checkout");
  const confirm = useConfirmCheckout(workspaceId);
  const sent = useRef<string | null>(null);
  useEffect(() => {
    if (!sessionId?.startsWith("cs_") || sent.current === sessionId) return;
    sent.current = sessionId;
    confirm.mutate(sessionId, { onSettled: () => router.replace(pathname) });
  }, [sessionId, confirm, router, pathname]);
  return confirm.isPending;
}

/**
 * Shows the workspace while its billing is in order. A new one asks for its
 * card first; workspaces from before that don't need one until a month's
 * fee is owed. During the week's grace after a payment problem, a
 * banner says so on every page; once the workspace locks, every page but
 * Billing and account settings is the lock screen. The API refuses a locked
 * workspace's other routes too.
 */
export function BillingGate({
  workspaceId,
  children,
}: {
  workspaceId: string;
  children: ReactNode;
}) {
  const pathname = usePathname();
  const confirming = useCheckoutReturn(workspaceId);
  const billing = useBilling(workspaceId);
  const standing = billing.data?.standing;
  const open = ["/settings/billing", "/account"].some((page) =>
    pathname.startsWith(`/workspaces/${workspaceId}${page}`),
  );
  if (billing.isPending) return <Skeleton className="h-48 w-full" />;
  if (!billing.data || !standing) return children;
  // The Billing page already offers to add the first card.
  if (standing.problem === "card_required" && open) return children;
  if (standing.stage === "warning" || open) {
    return (
      <>
        <WarningBanner
          workspaceId={workspaceId}
          billing={billing.data}
          standing={standing}
        />
        {children}
      </>
    );
  }
  return (
    <LockScreen
      workspaceId={workspaceId}
      billing={billing.data}
      standing={standing}
      confirming={confirming}
    />
  );
}
