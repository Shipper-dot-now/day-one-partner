/**
 * What an AI agent connected to a workspace can do, for the person deciding
 * whether to allow it. Keep it true to the routes: an agent can do anything
 * its person's role allows except what `browserOnly` (apps/api/src/auth/
 * bearer.ts) keeps for the dashboard.
 */
export const agentPowers = {
  anyone: [
    "See and download your affiliates, customers, commissions and payouts, with names, emails and payout details",
  ],
  managers: [
    "Have business data sent to another web address as things happen",
    "Approve affiliates and commissions, change rates and credit sales",
    "Create payouts, download payout files and mark payouts as paid or cancelled",
    "Change your programs, connections, branding and import",
  ],
  never:
    "It can't send money, change your PayPal connection, make API keys, or see your Stripe or old platform's keys.",
};
