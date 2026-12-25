/** What the MCP server tells an agent when it connects. */
export const serverInstructions = `Day One Partner runs a company's affiliate program on Stripe. These tools act in one workspace as the person whose API key or sign-in you use, with their role: members can read; owners and admins can also change settings, review affiliates and commissions, and record payouts. A refused call returns the API's status and reasons; pass them on rather than retrying.

Areas: setup and tracking (get_setup_guide, get_setup_status), programs and stats, affiliates, commissions, payouts, announcements (emails to affiliates), banners and files for affiliates, webhooks and Slack channels for events, and imports from Rewardful, FirstPromoter, Tolt or Dub.

Money is an integer count of minor units as a string with an ISO currency code ({amount: "1500", currency: "USD"} is $15.00), never a decimal. Percentages are basis points: 2000 = 20%.

Day One Partner never sends money through these tools: the company pays promoters, and the payout tools record what happened. Payouts can't be sent automatically: the company pays from a payout file. Settling a payout by hand and adjusting a commission are for a person signed in to the dashboard only; the API refuses them to agents (403 api_key_not_allowed), so tell the owner to do them there. Ask the owner before anything that changes money owed or can't be undone (tools marked destructive), and before changing a program's terms.`;
