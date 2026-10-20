"use client";

import type { Schemas } from "@dop/api-client";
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
import { formatMoney } from "@/lib/money";
import { BatchDownloads } from "./batch-downloads";
import { methodLabels, payoutStatusLabels } from "./labels";
import { MarkPaidDialog } from "./mark-paid-dialog";
import { useCancelPayout } from "./queries";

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
  const pending = payout.status === "pending";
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
          <Button
            size="sm"
            variant="ghost"
            disabled={cancel.isPending}
            onClick={() => cancel.mutate(payout.id)}
          >
            Cancel
          </Button>
        </div>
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
