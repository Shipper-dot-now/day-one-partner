import { lockWorkspaceMoney, type Transaction } from "@dop/db";
import {
  type ProviderEventInput,
  readPolarDispute,
  recordProviderEvent,
} from "@dop/providers";
import type { JobQueue } from "@dop/queue";
import { z } from "zod";
import { disputeNeedsRepair } from "../commissions/provider-disputes.ts";
import { latestPolarDispute } from "../provider-events/polar.ts";

const Envelope = z.object({ data: z.unknown() });

/** Preserve raw observations. Repeated states only need a fresh job when
 * the outcome changed back, or a previously processed outcome needs repair. */
export async function recordPolarDispute(
  tx: Transaction,
  boss: JobQueue,
  event: ProviderEventInput,
) {
  const move = readPolarDispute(Envelope.parse(event.payload).data);
  if (!move) return false;
  await lockWorkspaceMoney(tx, event.workspaceId);
  const latest = await latestPolarDispute(tx, event, move);
  if (
    latest?.outcome.move === move.move &&
    latest.outcome.amount === move.amount
  ) {
    if (
      !latest.event.processedAt ||
      !(await disputeNeedsRepair(
        tx,
        { ...event, paymentId: move.orderId },
        {
          objectId: move.objectId,
          withdrawn: move.move === "take" ? move.amount : 0n,
        },
      ))
    )
      return false;
  }
  if (await recordProviderEvent(tx, { boss, event })) return true;
  const previous = latest?.event.id ?? `${event.accountId}:${event.livemode}`;
  return recordProviderEvent(tx, {
    boss,
    event: { ...event, eventId: `${event.eventId}:after:${previous}` },
  });
}
