const { asSample, hookTrigger } = require("../lib/hooks");
const { inWorkspace } = require("../lib/api");
const samples = require("../lib/samples");

/** Payouts from the latest batches, newest first, with one of `statuses`. */
async function recentPayouts(z, bundle, type, statuses) {
  const { batches } = await inWorkspace(z, bundle, {
    method: "GET",
    path: "/payout-batches",
  });
  return batches
    .flatMap((batch) => batch.payouts)
    .filter((payout) => statuses.includes(payout.status))
    .slice(0, 3)
    .map((payout) => asSample(type, payout));
}

const paid = hookTrigger({
  key: "payout_paid",
  noun: "Payout",
  label: "Payout Paid",
  description:
    "Triggers when a payout to an affiliate is marked paid (one for each payout in a batch).",
  eventTypes: ["payout.paid"],
  list: (z, bundle) => recentPayouts(z, bundle, "payout.paid", ["paid"]),
  sample: { ...samples.payout, event: samples.event("payout.paid") },
});

const undone = hookTrigger({
  key: "payout_undone",
  noun: "Payout",
  label: "Payout Returned or Cancelled",
  description:
    "Triggers when a paid payout comes back, or a pending payout is cancelled.",
  eventTypes: ["payout.returned", "payout.cancelled"],
  list: (z, bundle) =>
    recentPayouts(z, bundle, "payout.returned", ["returned", "cancelled"]),
  sample: {
    ...samples.payout,
    status: "returned",
    returnedAt: "2026-12-03T09:00:00.000Z",
    event: samples.event("payout.returned"),
  },
});

module.exports = { paid, undone };
