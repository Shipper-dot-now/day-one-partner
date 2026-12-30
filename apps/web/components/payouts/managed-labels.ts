import type { Schemas } from "@dop/api-client";
import { methodLabels } from "./labels";

type Payout = Schemas["Payout"];

/**
 * Whether a person can record a pending payout paid. A managed payout is
 * paid and settled only by the payout service, so never by hand.
 */
export const markableByHand = (payout: Payout) => payout.method !== "managed";

/** How to pay what's left of an open batch. */
export function openBatchNote(payouts: Payout[]): string {
  const pending = payouts.filter((payout) => payout.status === "pending");
  const unsent = pending.filter((payout) => !payout.sentVia);
  if (pending.length > 0 && unsent.length === 0)
    return "On its way: it's done once every payout is confirmed.";
  const managed = unsent.some((payout) => !markableByHand(payout));
  const byHand = unsent.some(markableByHand);
  if (managed && !byHand) return "Send it with managed payouts.";
  if (managed)
    return "Send the managed payouts with their button. Send the rest with PayPal, or download a file, send the money and mark it paid.";
  return "Send it with PayPal, or download a file, send the money and mark it paid.";
}

/** Where a payout on its way stands, or null when it isn't on its way. */
export function sendingNote(payout: Payout): string | null {
  if (!payout.sentVia || payout.status !== "pending") return null;
  if (payout.sentVia === "managed")
    return payout.sentAt
      ? "Sent, waiting for the payout service to confirm"
      : "Sending through managed payouts…";
  const via = methodLabels[payout.sentVia];
  return payout.sentAt
    ? `Sent with ${via}, waiting for ${via} to confirm`
    : `Sending with ${via}…`;
}

/**
 * Whether the provider's note on a payout is a problem. A managed payout
 * still on its way only says what it waits for (the company's bank debit
 * to clear), which needs nothing done.
 */
export const providerErrorIsProblem = (payout: Payout) =>
  !(payout.status === "pending" && payout.sentVia === "managed");

/** What to do with a batch just created. */
export function createdMessage(payouts: Payout[]): string {
  return payouts.every((payout) => !markableByHand(payout))
    ? "Payout created. Send it with managed payouts."
    : "Payout created. Download a file to pay.";
}

/**
 * A tax form's last valid day. It's stored as that day's final instant in
 * UTC, so it's read in UTC: in local time it would show the next day east
 * of Greenwich.
 */
export function formatLastDay(iso: string, locale?: string): string {
  return new Intl.DateTimeFormat(locale, {
    dateStyle: "medium",
    timeZone: "UTC",
  }).format(new Date(iso));
}
