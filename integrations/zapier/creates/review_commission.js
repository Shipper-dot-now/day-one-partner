const { inWorkspace } = require("../lib/api");

const DECISIONS = { approve: "Approve", reject: "Reject" };

module.exports = {
  key: "review_commission",
  noun: "Commission",
  display: {
    label: "Approve or Reject Held Commission",
    description:
      "Approves or rejects a commission held for review (the program holds new commissions, or this one was flagged). A rejected commission's net becomes zero.",
  },
  operation: {
    inputFields: [
      {
        key: "commissionId",
        dynamic: "held_commission.id.label",
        label: "Commission ID",
        required: true,
        helpText: "The `id` of a commission from the New Commission trigger.",
      },
      {
        key: "decision",
        label: "Decision",
        required: true,
        choices: DECISIONS,
      },
    ],
    perform: async (z, bundle) => {
      const commissionId = String(bundle.inputData.commissionId).trim();
      const { decision } = bundle.inputData;
      if (!DECISIONS[decision]) {
        throw new z.errors.Error(
          "Decision must be approve or reject.",
          "invalid_decision",
          400,
        );
      }
      await inWorkspace(z, bundle, {
        method: "POST",
        path: `/commissions/${encodeURIComponent(commissionId)}/review`,
        body: { decision },
      });
      return { id: commissionId, decision, reviewed: true };
    },
    sample: {
      id: "019a5c4e-0000-7000-8000-000000000002",
      decision: "approve",
      reviewed: true,
    },
  },
};
