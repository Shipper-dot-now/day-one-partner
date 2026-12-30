"use client";

import type { Schemas } from "@dop/api-client";
import { ConfirmAction } from "@/components/confirm-action";
import { formatMoney } from "@/lib/money";
import { useSendBatch } from "./automatic-queries";
import { useManagedQuote, useSendManaged } from "./managed-queries";

type Batch = Schemas["PayoutBatch"];
type Payout = Schemas["Payout"];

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
export function SendWithPayPal({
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

/** The cost of a managed send, per currency, in words. */
function quoteText(quote: Schemas["ManagedQuote"]["quote"]) {
  return quote
    .map(
      (line) =>
        `${formatMoney(line.total)} (${formatMoney(line.amount)} to promoters + ${formatMoney(line.fee)} fee)`,
    )
    .join(" and ");
}

/**
 * Sends the batch's managed payouts: the company's saved payment method
 * is charged for them plus the fee, then each promoter is paid.
 */
export function SendManaged({
  workspaceId,
  batch,
}: {
  workspaceId: string;
  batch: Batch;
}) {
  const send = useSendManaged(workspaceId);
  const unsent = batch.payouts.filter(
    (p) => p.status === "pending" && p.method === "managed" && !p.sentVia,
  );
  const quote = useManagedQuote(workspaceId, batch.id, unsent.length > 0);
  if (!unsent.length) return null;
  const cost = quote.data ? quoteText(quote.data) : null;
  return (
    <ConfirmAction
      label={`Send ${unsent.length} with managed payouts`}
      variant="default"
      title={`Send ${totalOf(unsent)} with managed payouts?`}
      description={`${cost ? `Your saved payment method is charged ${cost}.` : "Your saved payment method is charged for these payouts plus the fee."} Each promoter is paid once the charge goes through: a card at once, a bank debit in a few business days. A payout we can't deliver is refunded to you, fee included.`}
      confirmLabel="Charge and send"
      pending={send.isPending || quote.isPending}
      onConfirm={(close) => send.mutate(batch.id, { onSuccess: close })}
    />
  );
}
