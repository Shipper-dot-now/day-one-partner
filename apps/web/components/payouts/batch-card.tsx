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
import { useSendBatch, useSettleByHand } from "./automatic-queries";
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
  // Money on its way through PayPal is settled by PayPal's answer.
  const pending = payout.status === "pending" && !payout.sentVia;
  const amount = formatMoney(payout.amount);
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-2 py-3 text-sm">
      <div className="min-w-0 flex-1">
        <p className="font-medium">{payout.affiliate.name}</p>
        <p className="text-muted-foreground">
          {methodLabels[payout.method]} · {payout.recipientEmail}
          {payout.paidAt && ` · paid ${date.format(new Date(payout.paidAt))}`}
        </p>
        <Sending payout={payout} />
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
        {payout.status === "pending" && payout.sentVia
          ? "Sending"
          : payoutStatusLabels[payout.status]}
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
      {canManage &&
        payout.status === "pending" &&
        payout.sentVia &&
        payout.providerError && (
          <SettleByHand workspaceId={workspaceId} payout={payout} />
        )}
      {canManage && payout.status === "paid" && !payout.sentVia && (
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

/**
 * The way out for a payout stuck being sent (PayPal says why): after
 * checking PayPal, record that it was paid, or that it never went.
 */
function SettleByHand({
  workspaceId,
  payout,
}: {
  workspaceId: string;
  payout: Payout;
}) {
  const settle = useSettleByHand(workspaceId);
  const amount = formatMoney(payout.amount);
  const to = payout.affiliate.name;
  return (
    <div className="flex gap-2">
      <ConfirmAction
        label="PayPal paid it"
        variant="ghost"
        title={`Did PayPal pay ${to} the ${amount}?`}
        description="Only if you can see the payment in PayPal. It's recorded as paid and comes off their balance."
        confirmLabel="Record as paid"
        pending={settle.isPending}
        onConfirm={(close) =>
          settle.mutate(
            { payoutId: payout.id, outcome: "paid" },
            { onSuccess: close },
          )
        }
      />
      <ConfirmAction
        label="It wasn't sent"
        variant="ghost"
        title={`Check PayPal: was the ${amount} to ${to} never sent?`}
        description="Only if PayPal shows no payment to them for it. It's cancelled and owed again, so your next payout pays it: if PayPal did send it, they'd be paid twice."
        confirmLabel="Record as not sent"
        pending={settle.isPending}
        onConfirm={(close) =>
          settle.mutate(
            { payoutId: payout.id, outcome: "not_sent" },
            { onSuccess: close },
          )
        }
      />
    </div>
  );
}

/** Where a payout sent through PayPal stands, and why one didn't go. */
function Sending({ payout }: { payout: Payout }) {
  const via = payout.sentVia ? methodLabels[payout.sentVia] : null;
  if (via && payout.status === "pending")
    return (
      <>
        <p className="text-muted-foreground">
          {payout.sentAt
            ? `Sent with ${via}, waiting for ${via} to confirm`
            : `Sending with ${via}…`}
        </p>
        {payout.providerError && (
          <p className="text-destructive">{payout.providerError}</p>
        )}
      </>
    );
  if (!payout.providerError) return null;
  return <p className="text-destructive">{payout.providerError}</p>;
}

/** "$12.00 + €5.00": the payouts' amounts, added up per currency. */
function totalOf(payouts: Payout[]) {
  const sums = new Map<string, bigint>();
  for (const { amount } of payouts)
    sums.set(
      amount.currency,
      (sums.get(amount.currency) ?? 0n) + BigInt(amount.amount),
    );
  return [...sums]
    .map(([currency, amount]) =>
      formatMoney({ amount: amount.toString(), currency }),
    )
    .join(" + ");
}

/** Sends the batch's PayPal payouts through the connected account. */
function SendWithPayPal({
  workspaceId,
  batch,
}: {
  workspaceId: string;
  batch: Batch;
}) {
  const send = useSendBatch(workspaceId);
  const unsent = batch.payouts.filter(
    (p) => p.status === "pending" && p.method === "paypal" && !p.sentVia,
  );
  if (!unsent.length) return null;
  const total = totalOf(unsent);
  return (
    <ConfirmAction
      label={`Send ${unsent.length} with PayPal`}
      variant="default"
      title={`Send ${total} with PayPal?`}
      description="It goes out now from your PayPal balance, which must cover it and PayPal's fee. Each payout is marked paid, or comes back here, as PayPal reports. Payouts already in a PayPal or Wise file you downloaded aren't sent, so no one is paid twice."
      confirmLabel="Send now"
      pending={send.isPending}
      onConfirm={(close) => send.mutate(batch.id, { onSuccess: close })}
    />
  );
}

/** One payout run: its files to pay with, and each affiliate's payment. */
export function BatchCard({
  workspaceId,
  batch,
  canManage,
  paypalConnected,
}: {
  workspaceId: string;
  batch: Batch;
  canManage: boolean;
  paypalConnected: boolean;
}) {
  const pending = batch.payouts.filter(
    (p) => p.status === "pending" && !p.sentVia,
  );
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
            ? "Send it with PayPal, or download a file, send the money and mark it paid."
            : "Every payout here is settled."}
        </CardDescription>
        <CardAction>
          <Badge variant={open ? "secondary" : "default"}>
            {open ? "To pay" : "Done"}
          </Badge>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {canManage && paypalConnected && (
          <SendWithPayPal workspaceId={workspaceId} batch={batch} />
        )}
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
