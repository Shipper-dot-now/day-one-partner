"use client";

import {
  CheckCircle2Icon,
  RefreshCwIcon,
  TriangleAlertIcon,
} from "lucide-react";
import { useConnectedProviders } from "@/components/workspace/queries";
import { useReconciliation } from "./queries";

const relative = new Intl.RelativeTimeFormat(undefined, { numeric: "auto" });

function ago(iso: string): string {
  const hours = Math.round((Date.parse(iso) - Date.now()) / 3_600_000);
  if (hours > -1) return "within the hour";
  if (hours > -48) return relative.format(hours, "hour");
  return relative.format(Math.round(hours / 24), "day");
}

/**
 * When the numbers were last checked against Stripe, and how it went. The
 * daily check is Stripe's alone (Paddle and Polar catch up hourly instead),
 * so a workspace that never had one and hasn't connected Stripe sees nothing.
 */
export function ReconciliationStatus({ workspaceId }: { workspaceId: string }) {
  const { data: run } = useReconciliation(workspaceId);
  const usesStripe = useConnectedProviders(workspaceId)?.includes("stripe");
  if (run === undefined) return null;
  if (run === null) {
    if (!usesStripe) return null;
    return (
      <p className="flex items-center gap-2 text-muted-foreground text-sm">
        <RefreshCwIcon className="size-4" />
        Commissions are checked against Stripe every day. The first check
        hasn&apos;t run yet.
      </p>
    );
  }
  if (run.status === "failed") {
    return (
      <p className="flex items-center gap-2 text-destructive text-sm">
        <TriangleAlertIcon className="size-4" />
        The last check against Stripe ({ago(run.finishedAt)}) couldn&apos;t
        finish. It will try again tomorrow.
      </p>
    );
  }
  const fixed = Object.values(run.fixed).reduce((sum, n) => sum + n, 0);
  return (
    <p className="flex items-center gap-2 text-muted-foreground text-sm">
      <CheckCircle2Icon className="size-4 text-primary" />
      Matches Stripe, checked {ago(run.finishedAt)}
      {fixed > 0 &&
        ` (${fixed} missed ${fixed === 1 ? "update was" : "updates were"} filled in)`}
      .
    </p>
  );
}
