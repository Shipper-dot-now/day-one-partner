"use client";

import Link from "next/link";
import { useBilling } from "@/components/billing/queries";
import { useSetupSteps } from "./setup-steps";

/**
 * A small reminder at the foot of the sidebar until every setup step is
 * done or skipped. It links back to the checklist and never blocks anything.
 */
export function FinishSetup({ workspaceId }: { workspaceId: string }) {
  const setup = useSetupSteps(workspaceId);
  const standing = useBilling(workspaceId).data?.standing;
  // The page asks for the card first; the steps open after it.
  if (standing?.problem === "card_required") return null;
  if (setup.loading || setup.complete) return null;
  const { done, steps } = setup;
  const next = steps.find((step) => !step.done && !step.skipped);
  return (
    <Link
      href={`/workspaces/${workspaceId}`}
      className="block space-y-2 rounded-lg border bg-background p-3 text-sm transition-colors hover:bg-muted/60 group-data-[collapsible=icon]:hidden"
    >
      <span className="flex items-center justify-between gap-2">
        <span className="font-medium">Finish setup</span>
        <span className="text-muted-foreground tabular-nums">
          {done}/{steps.length}
        </span>
      </span>
      <span
        className="block h-1.5 overflow-hidden rounded-full bg-muted"
        role="progressbar"
        aria-label="Setup progress"
        aria-valuemin={0}
        aria-valuemax={steps.length}
        aria-valuenow={done}
      >
        <span
          className="block h-full rounded-full bg-primary"
          style={{ width: `${(done / steps.length) * 100}%` }}
        />
      </span>
      {next && (
        <span className="block text-muted-foreground text-xs">
          Next: {next.title}
        </span>
      )}
    </Link>
  );
}
