const { inWorkspace } = require("../lib/api");

const DECISIONS = { approve: "Approve", reject: "Reject", suspend: "Suspend" };
const STATUS_AFTER = {
  approve: "approved",
  reject: "rejected",
  suspend: "suspended",
};

module.exports = {
  key: "decide_affiliate",
  noun: "Affiliate",
  display: {
    label: "Approve, Reject or Suspend Affiliate",
    description:
      "Decides on an affiliate: approve an applicant (or bring back a rejected or suspended one), reject an applicant, or suspend an approved affiliate.",
  },
  operation: {
    inputFields: [
      {
        key: "affiliateId",
        dynamic: "affiliate_choice.id.label",
        label: "Affiliate ID",
        required: true,
        helpText:
          "The `id` of an affiliate from a trigger such as New Affiliate Application, or from Find Affiliate.",
      },
      {
        key: "decision",
        label: "Decision",
        required: true,
        choices: DECISIONS,
      },
    ],
    perform: async (z, bundle) => {
      const affiliateId = String(bundle.inputData.affiliateId).trim();
      const { decision } = bundle.inputData;
      if (!STATUS_AFTER[decision]) {
        throw new z.errors.Error(
          "Decision must be approve, reject or suspend.",
          "invalid_decision",
          400,
        );
      }
      await inWorkspace(z, bundle, {
        method: "POST",
        path: `/affiliates/${encodeURIComponent(affiliateId)}/decision`,
        body: { decision },
      });
      return { id: affiliateId, decision, status: STATUS_AFTER[decision] };
    },
    sample: {
      id: "019a5c4e-0000-7000-8000-000000000001",
      decision: "approve",
      status: "approved",
    },
  },
};
