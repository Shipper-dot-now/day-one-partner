# Slack

A company can post its program's events to Slack channels: new
affiliates, commissions and payouts, each as a short message with a link
to the dashboard. Owners and admins add channels under **Connect → Slack**,
an agent with `add_slack_channel`, or code with the webhooks API.

## Adding a channel

Slack gives each channel an *incoming webhook* address:

1. In Slack, [create an app](https://api.slack.com/apps?new_app=1) from
   scratch (say, "Day 1 Partner") in the company's workspace.
2. Under **Incoming Webhooks**, switch them on, then **Add New Webhook**
   and choose the channel.
3. Paste the address (`https://hooks.slack.com/services/…`) on the Slack
   page, name the channel if you like, and pick events (none means all).

**Send test message** posts "Day 1 Partner is connected" to check it.

No Slack app of ours is installed and no Slack account is linked: the
address alone posts to its one channel. That keeps it working the same for
self-hosters, with nothing to register at Slack.

## How it works

A channel is a webhook endpoint of kind `slack` (`webhook_endpoints.kind`),
so it shares everything in [webhooks.md](webhooks.md): one delivery per
event, written with the change; the same retries for about a day; the
same delivery log (which keeps the event as JSON); the same limit of 20
endpoints per workspace; turning it off pauses it.

What differs:

- **The address** must be a Slack incoming webhook (`hooks.slack.com` or
  `hooks.slack-gov.com`, `/services/…`). The API never shows it whole: its
  last part works like a password, so it comes back as
  `https://hooks.slack.com/services/T…/B…/…`. Replace it by sending a new
  one.
- **The body** is a Slack message built at send time by
  `slackMessage` (`packages/core/src/slack.ts`): a line such as
  "*Commission earned*: $9.80 for Dana (dana@example.com) on a $49.00
  sale", then the program's name and an "Open in Day 1 Partner" link.
  Names people chose are escaped, so nobody can ping `@channel` from a
  sign-up form.
- **When Slack says the webhook is gone** (404: removed or its app
  uninstalled; 410: the channel was archived), the channel turns off and
  the log says to add it again with a new address.
- The webhooks page lists only `webhook` endpoints and the Slack page
  only `slack` ones.

## Code

- Message and address rules: `packages/core/src/slack.ts`
- Sending: `apps/worker/src/webhooks/slack.ts`, used by `deliver.ts`
- Kind and masking: `apps/api/src/webhooks/json.ts`, routes in
  `apps/api/src/routes/webhooks.ts`
- MCP tool: `add_slack_channel` in `apps/api/src/mcp/webhook-tools.ts`
- Dashboard: `apps/web/components/slack/` and
  `apps/web/app/workspaces/[workspaceId]/settings/slack/`
