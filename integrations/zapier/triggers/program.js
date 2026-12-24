const { programs } = require("../lib/hooks");

/** The workspace's programs, for the Program dropdowns. Hidden. */
module.exports = {
  key: "program",
  noun: "Program",
  display: {
    label: "New Program",
    description:
      "Lists your affiliate programs, for choosing one in other steps.",
    hidden: true,
  },
  operation: {
    perform: async (z, bundle) => (await programs(z, bundle)).slice().reverse(),
    sample: {
      id: "019a5c4e-0000-7000-8000-0000000000a1",
      name: "Acme Partners",
      slug: "acme",
    },
  },
};
