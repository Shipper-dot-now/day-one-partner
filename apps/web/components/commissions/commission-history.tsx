import type { Schemas } from "@dop/api-client";
import { formatMoney } from "@/lib/money";
import { PROVIDER_LABELS } from "@/lib/payment-providers";

type Detail = Schemas["CommissionDetail"];
const entryLabels: Record<Schemas["CommissionEntry"]["kind"], string> = {
  earned: "Commission earned",
  refund: "Refund",
  refund_reversed: "Refund reversed",
  dispute: "Dispute",
  dispute_reinstated: "Disputed funds reinstated",
  rejected: "Commission rejected",
  superseded: "Replaced by an earlier payment",
  opening_balance: "Opening balance",
  payout: "Payout",
  payout_returned: "Payout returned",
  adjustment: "Adjusted by hand",
};
const date = new Intl.DateTimeFormat(undefined, {
  dateStyle: "medium",
  timeStyle: "short",
});

/** Why and by whom an adjustment entry was made, in words. */
function adjustmentNote(detail: Detail, entryId: string): string | null {
  const adjustment = detail.adjustments.find((a) => a.entryId === entryId);
  if (!adjustment) return null;
  const by = adjustment.by?.name ?? "someone no longer in the workspace";
  return `${adjustment.reason} (by ${by})`;
}

function historyOf(detail: Detail) {
  const events = detail.entries.map((entry) => ({
    id: entry.id,
    at: entry.createdAt,
    title: entryLabels[entry.kind],
    description: adjustmentNote(detail, entry.id),
    amount: entry.amount as Schemas["Money"] | null,
    stripeObjectId: entry.stripeObjectId,
    stripeEventId: entry.stripeEventId,
    stripeAmount: entry.stripeAmount,
  }));
  if (detail.review) {
    const review = detail.review;
    events.push({
      id: "review",
      at: review.at,
      title:
        review.decision === "approved" ? "Review approved" : "Review rejected",
      description: review.by
        ? `Reviewed by ${review.by.name}`
        : "Reviewer no longer available",
      amount: null,
      stripeObjectId: null,
      stripeEventId: null,
      stripeAmount: null,
    });
  }
  return events.sort(
    (a, b) => a.at.localeCompare(b.at) || a.id.localeCompare(b.id),
  );
}

export function CommissionHistory({ detail }: { detail: Detail }) {
  const events = historyOf(detail);
  const provider = PROVIDER_LABELS[detail.commission.provider];
  return (
    <div className="space-y-4">
      <p className="text-muted-foreground text-sm">
        Dates below show when each change was recorded. Amounts show its effect
        on this commission.
      </p>
      {events.length === 0 && <p>No history has been recorded.</p>}
      <ol className="divide-y">
        {events.map((event) => (
          <li key={event.id} className="space-y-2 py-4">
            <div className="flex flex-wrap justify-between gap-2">
              <div>
                <p className="font-medium">{event.title}</p>
                <time
                  dateTime={event.at}
                  className="text-muted-foreground text-sm"
                >
                  {date.format(new Date(event.at))}
                </time>
              </div>
              {event.amount && (
                <p className="font-medium tabular-nums">
                  {BigInt(event.amount.amount) > 0n ? "+" : ""}
                  {formatMoney(event.amount)}
                </p>
              )}
            </div>
            {event.description && (
              <p className="text-sm">{event.description}</p>
            )}
            {event.stripeAmount && (
              <p className="text-muted-foreground text-sm">
                Underlying sale adjustment: {formatMoney(event.stripeAmount)}
              </p>
            )}
            {event.stripeObjectId && (
              <p className="break-all font-mono text-xs">
                {provider} object: {event.stripeObjectId}
              </p>
            )}
            {event.stripeEventId && (
              <p className="break-all font-mono text-xs">
                {provider} event: {event.stripeEventId}
              </p>
            )}
          </li>
        ))}
      </ol>
    </div>
  );
}
