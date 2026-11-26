"use client";

import type { Schemas } from "@dop/api-client";
import { useState } from "react";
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
import { Button } from "@/components/ui/button";
import { formatMoney } from "@/lib/money";
import { useMarkPaid } from "./queries";

/**
 * Records that money was sent, after asking: it takes the amounts off
 * affiliates' balances for good, and nothing here sends money itself.
 */
export function MarkPaidDialog({
  workspaceId,
  batchId,
  payouts,
  label,
}: {
  workspaceId: string;
  batchId: string;
  /** The pending payouts this marks paid. */
  payouts: Schemas["Payout"][];
  label: string;
}) {
  const [open, setOpen] = useState(false);
  const markPaid = useMarkPaid(workspaceId);
  const single = payouts.length === 1 ? payouts[0] : undefined;
  return (
    <AlertDialog open={open} onOpenChange={setOpen}>
      <AlertDialogTrigger
        render={<Button size="sm" variant={single ? "outline" : "default"} />}
      >
        {label}
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>
            {single
              ? `Mark ${formatMoney(single.amount)} to ${single.affiliate.name} as paid?`
              : `Mark ${payouts.length} payouts as paid?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            Only do this once the money has been sent through PayPal, Wise or
            your bank. Each affiliate&apos;s balance goes down by what they were
            paid, and this can&apos;t be undone.
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel>Not yet</AlertDialogCancel>
          <AlertDialogAction
            disabled={markPaid.isPending}
            onClick={() =>
              markPaid.mutate(
                {
                  batchId,
                  ...(single ? { payoutIds: [single.id] } : {}),
                },
                { onSuccess: () => setOpen(false) },
              )
            }
          >
            {markPaid.isPending ? "Saving…" : "Mark paid"}
          </AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}
