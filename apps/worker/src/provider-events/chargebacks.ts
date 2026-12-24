import { type PaddleAdjustment, readPaddleAdjustment } from "@dop/providers";
import { z } from "zod";

type Stored = { id: string; payload: unknown };
const Envelope = z.object({
  occurred_at: z.string().optional(),
  data: z.unknown(),
});

// Date.parse stops at milliseconds. Preserve the remaining fractional
// seconds so closely spaced debits do not get paired by ID instead.
function occurrence(raw: string) {
  const fraction = raw.match(/\.(\d+)/)?.[1] ?? "";
  return (
    BigInt(Date.parse(raw) || 0) * 1_000_000n +
    BigInt(fraction.slice(3, 9).padEnd(6, "0"))
  );
}

/** Keep the first occurrence for ordering, even after a status update.
 * An explicit reversed status identifies the chargeback. Its companion
 * chargeback_reverse must not also restore a different debit. */
function orderedDisputes(events: Stored[]) {
  const seen = new Map<
    string,
    { at: bigint; adjustment: PaddleAdjustment; eventId: string }
  >();
  for (const event of events) {
    const envelope = Envelope.parse(event.payload);
    const adjustment = readPaddleAdjustment(envelope.data);
    if (adjustment?.kind !== "dispute") continue;
    const at = occurrence(envelope.occurred_at ?? "");
    const prior = seen.get(adjustment.adjustmentId);
    if (!prior)
      seen.set(adjustment.adjustmentId, { at, adjustment, eventId: event.id });
    else {
      if (at < prior.at) prior.at = at;
      if (adjustment.move === "restore") {
        prior.adjustment = adjustment;
        prior.eventId = event.id;
      }
    }
  }
  return [...seen.values()].sort(
    (a, b) =>
      Number(a.at - b.at) ||
      a.adjustment.adjustmentId.localeCompare(b.adjustment.adjustmentId),
  );
}

export function chargebacksIn(events: Stored[]) {
  const ordered = orderedDisputes(events);
  const named = ordered.filter((e) => e.adjustment.move === "restore");
  const debits = ordered.filter((e) => e.adjustment.move === "take");
  const reversals = ordered
    .filter((e) => e.adjustment.move === "reverse_dispute")
    .slice(named.length);
  // A reversal can arrive before its debit. Leave it unmatched until
  // an eligible debit is known, even if a newer debit is already here.
  let next = 0;
  for (const reversal of reversals) {
    const debit = debits[next];
    if (debit && debit.at <= reversal.at) {
      debit.eventId = reversal.eventId;
      next++;
    }
  }
  return [
    ...named.map((e) => ({
      objectId: e.adjustment.adjustmentId,
      withdrawn: 0n,
      currency: e.adjustment.currency,
      providerEventId: e.eventId,
    })),
    ...debits.map(({ adjustment, eventId }, index) => ({
      objectId: adjustment.adjustmentId,
      currency: adjustment.currency,
      withdrawn: index < next ? 0n : adjustment.amount,
      providerEventId: eventId,
    })),
  ];
}
