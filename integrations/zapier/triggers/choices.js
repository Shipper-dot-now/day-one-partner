const { inWorkspace } = require("../lib/api");
const { programs } = require("../lib/hooks");

const money = ({ amount, currency }) =>
  `${(Number(amount) / 100).toFixed(2)} ${currency}`;

/** The newest affiliates of every program, for the Affiliate dropdown. Hidden. */
const affiliate = {
  key: "affiliate_choice",
  noun: "Affiliate",
  display: {
    label: "Affiliate Choices",
    description:
      "Lists your newest affiliates, for choosing one in other steps.",
    hidden: true,
  },
  operation: {
    perform: async (z, bundle) => {
      const found = [];
      for (const program of await programs(z, bundle)) {
        const page = await inWorkspace(z, bundle, {
          method: "GET",
          path: `/programs/${encodeURIComponent(program.id)}/affiliates`,
          params: { limit: 50 },
        });
        for (const one of page.affiliates) {
          found.push({
            id: one.id,
            label: `${one.name} (${one.email}), ${one.status}, ${program.name}`,
            appliedAt: one.appliedAt,
          });
        }
      }
      return found
        .sort((a, b) => (a.appliedAt < b.appliedAt ? 1 : -1))
        .slice(0, 100);
    },
    sample: {
      id: "019a5c4e-0000-7000-8000-000000000001",
      label: "Dana Rivers (dana@example.com), pending, Acme Partners",
    },
  },
};

/** Commissions held for review, for the Commission dropdown. Hidden. */
const heldCommission = {
  key: "held_commission",
  noun: "Commission",
  display: {
    label: "Held Commission Choices",
    description:
      "Lists commissions held for review, for choosing one in other steps.",
    hidden: true,
  },
  operation: {
    perform: async (z, bundle) => {
      const page = await inWorkspace(z, bundle, {
        method: "GET",
        path: "/commissions",
        params: { held: "true", limit: 100 },
      });
      return page.commissions.map((one) => ({
        id: one.id,
        label: `${money(one.earned)} for ${one.affiliate.name} (${one.affiliate.email}), ${one.paidAt.slice(0, 10)}`,
      }));
    },
    sample: {
      id: "019a5c4e-0000-7000-8000-000000000002",
      label: "9.80 USD for Dana Rivers (dana@example.com), 2026-11-07",
    },
  },
};

module.exports = { affiliate, heldCommission };
