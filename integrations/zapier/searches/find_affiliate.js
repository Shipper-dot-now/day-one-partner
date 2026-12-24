const { inWorkspace } = require("../lib/api");
const { programFilter, programs } = require("../lib/hooks");
const samples = require("../lib/samples");

module.exports = {
  key: "find_affiliate",
  noun: "Affiliate",
  display: {
    label: "Find Affiliate",
    description:
      "Finds an affiliate by their email address, in one program or in all of them.",
  },
  operation: {
    inputFields: [
      {
        key: "email",
        label: "Email",
        required: true,
        helpText: "The affiliate's email address, as they signed up.",
      },
      programFilter,
    ],
    perform: async (z, bundle) => {
      const email = String(bundle.inputData.email).trim().toLowerCase();
      const chosen = bundle.inputData.programId;
      const ids = chosen
        ? [chosen]
        : (await programs(z, bundle)).map((program) => program.id);
      const found = [];
      for (const programId of ids) {
        const page = await inWorkspace(z, bundle, {
          method: "GET",
          path: `/programs/${encodeURIComponent(programId)}/affiliates`,
          params: { search: email, limit: 20 },
        });
        for (const affiliate of page.affiliates) {
          if (affiliate.email.toLowerCase() === email)
            found.push({ ...affiliate, programId });
        }
      }
      return found;
    },
    sample: samples.affiliate,
  },
};
