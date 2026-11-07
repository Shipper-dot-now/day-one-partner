import type { CommissionChange } from "@dop/core";
import type { Executor } from "@dop/db";
import {
  affiliateWebhookData,
  commissionWebhookData,
  payoutWebhookData,
} from "./webhook-objects.ts";
import { emitWebhookEvent, type WebhookQueue } from "./webhooks.ts";

/*
 * One helper per kind of object, so every writer sends the same event the
 * same way. Each runs in the writer's transaction, after its change, and
 * builds the object (as it now is) only when an endpoint wants the event.
 */

/** An affiliate applied or joined (created), or the company changed them. */
export function emitAffiliateEvent(
  tx: Executor,
  input: {
    type: "affiliate.created" | "affiliate.updated";
    workspaceId: string;
    affiliateId: string;
    /** Affiliates aren't test or live; the app's own mode. */
    livemode: boolean;
  },
  queue?: WebhookQueue,
): Promise<string[]> {
  return emitWebhookEvent(
    tx,
    {
      type: input.type,
      workspaceId: input.workspaceId,
      livemode: input.livemode,
      data: () => affiliateWebhookData(tx, input.affiliateId),
    },
    queue,
  );
}

/**
 * A commission was earned (created), or reviewed, adjusted or reversed
 * (updated, with why in `data.change`).
 */
export function emitCommissionEvent(
  tx: Executor,
  input: (
    | { type: "commission.created" }
    | { type: "commission.updated"; change: CommissionChange }
  ) & {
    commission: { id: string; workspaceId: string; livemode: boolean };
  },
  queue?: WebhookQueue,
): Promise<string[]> {
  const { commission } = input;
  const change = input.type === "commission.updated" ? input.change : null;
  return emitWebhookEvent(
    tx,
    {
      type: input.type,
      workspaceId: commission.workspaceId,
      livemode: commission.livemode,
      data: async () => {
        const data = await commissionWebhookData(tx, commission.id);
        return change ? { ...data, change } : data;
      },
    },
    queue,
  );
}

/** A payout was marked paid, came back, or was cancelled. */
export function emitPayoutEvent(
  tx: Executor,
  input: {
    type: "payout.paid" | "payout.returned" | "payout.cancelled";
    payout: { id: string; workspaceId: string; livemode: boolean };
  },
  queue?: WebhookQueue,
): Promise<string[]> {
  const { payout } = input;
  return emitWebhookEvent(
    tx,
    {
      type: input.type,
      workspaceId: payout.workspaceId,
      livemode: payout.livemode,
      data: () => payoutWebhookData(tx, payout.id),
    },
    queue,
  );
}
