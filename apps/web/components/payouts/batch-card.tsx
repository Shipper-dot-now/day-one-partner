"use client";

import type { Schemas } from "@dop/api-client";
import { ConfirmAction } from "@/components/confirm-action";
import { Badge } from "@/components/ui/badge";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { formatMoney } from "@/lib/money";
import { BatchDownloads } from "./batch-downloads";
import { methodLabels, payoutStatusLabels } from "./labels";
import { MarkPaidDialog } from "./mark-paid-dialog";
import { useCancelPayout, useReturnPayout } from "./queries";

type Batch = Schemas["PayoutBatch"];
type Payout = Schemas["Payout"];

const date = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function PayoutRow({
  workspaceId,
  batchId,
  payout,
  canManage,
}: {
  workspaceId: string;
  batchId: string;
  payout: Payout;
  canManage: boolean;
}) {
  const cancel = useCancelPayout(workspaceId);
  const returned = useReturnPayout(workspaceId);
  const pending = payout.status === "pending";
  const amount = formatMoney(payout.amount);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{payout.affiliate.name}</p>
        <p className="text-muted-foreground">
          {methodLabels[payout.method]} · {payout.recipientEmail}
          {payout.paidAt && ` · paid ${date.format(new Date(payout.paidAt))}`}
        </p>
      </div>
      <span
        className={
          payout.status === "cancelled"
            ? "text-muted-foreground tabular-nums line-through"
            : "tabular-nums"
        }
      >
        {formatMoney(payout.amount)}
      </span>
      <Badge variant={payout.status === "paid" ? "default" : "secondary"}>
        {payoutStatusLabels[payout.status]}
      </Badge>
      {canManage && pending && (
        <div className="flex gap-2">
          <MarkPaidDialog
            workspaceId={workspaceId}
            batchId={batchId}
            payouts={[payout]}
            label="Mark paid"
          />
          <ConfirmAction
            label="Cancel"
            variant="ghost"
            title={`Cancel the ${amount} payout to ${payout.affiliate.name}?`}
            description="Only if you won't send it. Nothing was taken off their balance, so it's owed again and goes in your next payout."
            confirmLabel="Cancel payout"
            pending={cancel.isPending}
            onConfirm={(close) =>
              cancel.mutate(payout.id, { onSuccess: close })
            }
          />
        </div>
      )}
      {canManage && payout.status === "paid" && (
        <ConfirmAction
          label="Mark returned"
          variant="ghost"
          title={`Did the ${amount} to ${payout.affiliate.name} come back?`}
          description="For a payment PayPal returned unclaimed, or Wise rejected. The amount goes back on their balance and into your next payout. Check their payout details first."
          confirmLabel="Mark returned"
          pending={returned.isPending}
          onConfirm={(close) =>
            returned.mutate(payout.id, { onSuccess: close })
          }
        />
      )}
    </li>
  );
}

/** One payout run: its files to pay with, and each promoter's payment. */
export function BatchCard({
  workspaceId,
  batch,
  canManage,
}: {
  workspaceId: string;
  batch: Batch;
  canManage: boolean;
}) {
  const pending = batch.payouts.filter((p) => p.status === "pending");
  const open = batch.status === "open";
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          Payout of {date.format(new Date(batch.createdAt))}
        </CardTitle>
        <CardDescription>
          {batch.createdBy ? `Created by ${batch.createdBy}. ` : ""}
          {open
            ? "Download a file, send the money, then mark it paid."
            : "Every payout here is settled."}
        </CardDescription>
        <CardAction>
          <Badge variant={open ? "secondary" : "default"}>
            {open ? "To pay" : "Done"}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {canManage && batch.currencies.length > 0 && (
          <BatchDownloads workspaceId={workspaceId} batch={batch} />
        )}
        <ul className="divide-y">
          {batch.payouts.map((payout) => (
            <PayoutRow
              key={payout.id}
              workspaceId={workspaceId}
              batchId={batch.id}
              payout={payout}
              canManage={canManage}
            />
          ))}
        </ul>
        {canManage && pending.length > 1 && (
          <MarkPaidDialog
            workspaceId={workspaceId}
            batchId={batch.id}
            payouts={pending}
            label={`Mark all ${pending.length} as paid`}
          />
        )}
      </CardContent>
    </Card>
  );
}
