import type { Schemas } from "@dop/api-client";
import { describe, expect, it } from "vitest";
import {
  createdMessage,
  formatLastDay,
  markableByHand,
  openBatchNote,
  providerErrorIsProblem,
  sendingNote,
} from "./managed-labels";

type Payout = Schemas["Payout"];
const payout = (method: Payout["method"], more: Partial<Payout> = {}): Payout =>
  ({
    method,
    status: "pending",
    sentVia: null,
    sentAt: null,
    ...more,
  }) as Payout;

describe("managed payouts in a batch", () => {
  it("are never marked paid by hand", () => {
    expect(markableByHand(payout("managed"))).toBe(false);
    expect(markableByHand(payout("paypal"))).toBe(true);
    expect(markableByHand(payout("wise"))).toBe(true);
  });

  it("are sent with their own button, the rest as before", () => {
    expect(openBatchNote([payout("managed")])).toBe(
      "Send it with managed payouts.",
    );
    expect(openBatchNote([payout("managed"), payout("paypal")])).toMatch(
      /^Send the managed payouts with their button\. Send the rest/,
    );
    expect(openBatchNote([payout("wise")])).toBe(
      "Send it with PayPal, or download a file, send the money and mark it paid.",
    );
  });

  it("say they're on their way once all are sent", () => {
    const sent = payout("managed", {
      sentVia: "managed",
      sentAt: "2026-12-30T09:00:00.000Z",
    });
    expect(openBatchNote([sent])).toBe(
      "On its way: it's done once every payout is confirmed.",
    );
    expect(sendingNote(sent)).toBe(
      "Sent, waiting for the payout service to confirm",
    );
    expect(sendingNote(payout("paypal", { sentVia: "paypal" }))).toBe(
      "Sending with PayPal…",
    );
    expect(sendingNote(payout("managed"))).toBeNull();
  });

  it("waiting on the company's bank debit isn't shown as a problem", () => {
    expect(
      providerErrorIsProblem(
        payout("managed", { sentVia: "managed", sentAt: "2026-12-30" }),
      ),
    ).toBe(false);
    expect(
      providerErrorIsProblem(payout("managed", { status: "cancelled" })),
    ).toBe(true);
    expect(
      providerErrorIsProblem(payout("paypal", { sentVia: "paypal" })),
    ).toBe(true);
  });

  it("aren't paid with a file", () => {
    expect(createdMessage([payout("managed")])).toBe(
      "Payout created. Send it with managed payouts.",
    );
    expect(createdMessage([payout("managed"), payout("paypal")])).toBe(
      "Payout created. Download a file to pay.",
    );
  });
});

describe("a tax form's last valid day", () => {
  it("is the day it ends in UTC, wherever the reader is", () => {
    expect(formatLastDay("2029-12-31T23:59:59.999Z", "en-US")).toBe(
      "Dec 31, 2029",
    );
  });
});
