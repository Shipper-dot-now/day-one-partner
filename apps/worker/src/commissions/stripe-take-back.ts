import { type Executor, invoicePayments } from "@dop/db";
import { readInvoicePayment, readMoneyTakenBack } from "@dop/stripe";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import {
  pendingInvoiceLinks,
  storedTakeBacks,
} from "../stripe-events/references.ts";
import { reinstate, type TakeBackInput, takeBack } from "./take-back.ts";

const Event = z.object({ data: z.object({ object: z.unknown() }) });
const FAILED_REFUND = new Set(["failed", "canceled"]);

/** Which way a stored refund or dispute event moves money. */
export function takeBackAction(event: { type: string; payload: unknown }) {
  return stripeMovement(
    event.type.startsWith("refund.") ? "refund" : "dispute",
    Event.parse(event.payload).data.object,
    event.type,
  );
}

/** A listing supplies status alone. Stored events can also prove funds moved. */
export function stripeMovement(
  kind: TakeBackInput["kind"],
  raw: unknown,
  type?: string,
) {
  const object = readMoneyTakenBack(raw);
  if (kind === "refund") {
    const failed = type === "refund.failed" || FAILED_REFUND.has(object.status);
    return {
      kind: "refund" as const,
      object,
      action: failed ? reinstate : takeBack,
    };
  }
  const won =
    type === "charge.dispute.funds_reinstated" || object.status === "won";
  const lost =
    type === "charge.dispute.funds_withdrawn" || object.status === "lost";
  if (won) return { kind: "dispute" as const, object, action: reinstate };
  if (lost) return { kind: "dispute" as const, object, action: takeBack };
  return null;
}

/** The importer pages by ID and webhooks arrive in either order. If a
 * withdrawal is stale, also apply the recorded failure or reinstatement. */
export async function applyStripeTakeBack(
  db: Executor,
  input: TakeBackInput,
  scope: { stripeAccountId: string | null; includeUnassigned?: boolean },
  action: typeof takeBack,
) {
  const result = await action(db, input);
  if (result !== "reversed" || !input.object.paymentIntentId) return result;
  const events = await storedTakeBacks(
    db,
    { ...scope, workspaceId: input.workspaceId, livemode: input.livemode },
    input.object.paymentIntentId,
  );
  for (const prior of events) {
    const restore = takeBackAction(prior);
    if (
      restore?.action === reinstate &&
      restore.kind === input.kind &&
      restore.object.id === input.object.id
    ) {
      await reinstate(db, {
        ...input,
        object: restore.object,
        providerEventId: prior.id,
      });
      break;
    }
  }
  return result;
}

type PaymentScope = Parameters<typeof storedTakeBacks>[1];

export async function applyStoredMovement(
  db: Executor,
  scope: PaymentScope,
  event: { id: string; type: string; payload: unknown },
) {
  const move = takeBackAction(event);
  if (!move) return;
  const outcome = await applyStripeTakeBack(
    db,
    {
      workspaceId: scope.workspaceId,
      livemode: scope.livemode,
      kind: move.kind,
      object: move.object,
      providerEventId: event.id,
    },
    scope,
    move.action,
  );
  if (outcome === "reversed" || outcome === "reinstated") return move.kind;
}

/** Link embedded payments and replay every known payment for this invoice.
 * Webhook processing and daily repair both run this under the money lock. */
export async function replayPayment(
  db: Executor,
  scope: PaymentScope,
  payment: { invoiceId: string | null; paymentIntentId: string | null },
) {
  const ids = await paymentIds(db, scope, payment);
  const changes: string[] = [];
  for (const id of ids) {
    for (const event of await storedTakeBacks(db, scope, id)) {
      const kind = await applyStoredMovement(db, scope, event);
      if (kind) changes.push(`${kind}s`);
    }
  }
  return changes;
}

async function paymentIds(
  db: Executor,
  scope: PaymentScope,
  payment: { invoiceId: string | null; paymentIntentId: string | null },
) {
  const { invoiceId, paymentIntentId } = payment;
  const ids = new Set<string>();
  if (paymentIntentId) ids.add(paymentIntentId);
  if (invoiceId) {
    for (const event of await pendingInvoiceLinks(db, scope, invoiceId)) {
      const link = readInvoicePayment(Event.parse(event.payload).data.object);
      if (link) ids.add(link.paymentIntentId);
    }
    if (ids.size)
      await db
        .insert(invoicePayments)
        .values(
          [...ids].map((id) => ({
            workspaceId: scope.workspaceId,
            livemode: scope.livemode,
            stripeInvoiceId: invoiceId,
            stripePaymentIntentId: id,
          })),
        )
        .onConflictDoNothing();
    const links = await db
      .select({ id: invoicePayments.stripePaymentIntentId })
      .from(invoicePayments)
      .where(
        and(
          eq(invoicePayments.workspaceId, scope.workspaceId),
          eq(invoicePayments.livemode, scope.livemode),
          eq(invoicePayments.stripeInvoiceId, invoiceId),
        ),
      );
    for (const link of links) ids.add(link.id);
  }
  return ids;
}
