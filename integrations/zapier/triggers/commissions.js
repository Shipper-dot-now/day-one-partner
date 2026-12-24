const {
  asSample,
  hookTrigger,
  inProgram,
  programFilter,
} = require("../lib/hooks");
const { inWorkspace } = require("../lib/api");
const samples = require("../lib/samples");

// Why a commission.updated event was sent (docs/webhooks.md).
const CHANGES = {
  reviewed_approved: "You approved it after review",
  reviewed_rejected: "You rejected it after review",
  adjusted: "Adjusted by hand",
  refunded: "The payment was refunded",
  disputed: "The payment was disputed",
  refund_reversed: "A refund was undone",
  dispute_reinstated: "You won the dispute",
  superseded: "An earlier payment earned instead",
  catchup_cleared: "An imported customer's catch-up finished",
};

/** The newest commissions. The list leaves out their program. */
async function recentCommissions(z, bundle, type) {
  const page = await inWorkspace(z, bundle, {
    method: "GET",
    path: "/commissions",
    params: { limit: 3 },
  });
  return page.commissions.map((commission) => asSample(type, commission));
}

// The commission list leaves out the program, so a sample is kept whatever
// the program filter says; live events always carry it.
const sampleInProgram = (item, inputData) =>
  !item.programId || inProgram(item, inputData);

const created = hookTrigger({
  key: "commission_created",
  noun: "Commission",
  label: "New Commission",
  description:
    "Triggers when a referred customer's payment earns an affiliate a commission.",
  eventTypes: ["commission.created"],
  inputFields: [programFilter],
  accept: sampleInProgram,
  list: (z, bundle) => recentCommissions(z, bundle, "commission.created"),
  sample: { ...samples.commission, event: samples.event("commission.created") },
});

const updated = hookTrigger({
  key: "commission_updated",
  noun: "Commission",
  label: "Commission Changed",
  description:
    "Triggers when a commission is approved or rejected after review, adjusted, refunded or disputed. `change` says why.",
  eventTypes: ["commission.updated"],
  inputFields: [
    programFilter,
    {
      key: "change",
      label: "Change",
      choices: CHANGES,
      required: false,
      helpText:
        "Only this kind of change, such as a refund. Leave empty for every change.",
    },
  ],
  accept: (item, inputData) =>
    sampleInProgram(item, inputData) &&
    (!inputData.change || !item.change || item.change === inputData.change),
  list: async (z, bundle) =>
    (await recentCommissions(z, bundle, "commission.updated")).map((item) => ({
      ...item,
      change: bundle.inputData.change || "adjusted",
    })),
  sample: {
    ...samples.commission,
    change: "refunded",
    event: samples.event("commission.updated"),
  },
});

module.exports = { created, updated, CHANGES };
