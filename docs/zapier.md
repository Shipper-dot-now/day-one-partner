# Zapier

The Zapier integration connects a workspace to the apps a company already
uses, without code: "when someone applies, add them to my CRM", "when a
commission is earned, post it to a sheet", "when a form is filled in,
approve that affiliate". Its source is [`integrations/zapier`](../integrations/zapier),
a [Zapier Platform CLI](https://docs.zapier.com/platform/build-cli/overview)
app built only on the public API ([api.md](api.md)) and webhooks
([webhooks.md](webhooks.md)).

## Connecting

The company makes an API key on the **AI agents** page, as an owner or
admin, and pastes it into Zapier. Zapier checks it with
`GET /v1/credential`, which says which workspace and member the key acts
as, and names the connection after them ("Acme (olu@acme.com)"). Every
other request uses that workspace's id.

Self-hosters fill in **Server address** with their dashboard's https
origin; empty means the hosted service.

## What it does

| Kind | Name | Day 1 Partner side |
| --- | --- | --- |
| Instant trigger | New Affiliate Application | `affiliate.created`; optional Program filter |
| Instant trigger | Affiliate Approved, Rejected or Changed | `affiliate.updated`; optional Program and Status filters |
| Instant trigger | New Commission | `commission.created`; optional Program filter |
| Instant trigger | Commission Changed | `commission.updated`; optional Program and Change filters |
| Instant trigger | Payout Paid | `payout.paid` |
| Instant trigger | Payout Returned or Cancelled | `payout.returned`, `payout.cancelled` |
| Action | Approve, Reject or Suspend Affiliate | `POST …/affiliates/{id}/decision` |
| Action | Approve or Reject Held Commission | `POST …/commissions/{id}/review` |
| Search | Find Affiliate | Affiliate lists, searched by email; exact matches only |

Each trigger's item is the event's `data` (the object as the API returns
it, see [webhooks.md](webhooks.md#events)) plus `event`: its `id`, `type`,
`createdAt` and `livemode`. Hidden triggers fill the Program, Affiliate
and held Commission dropdowns.

## How the instant triggers work

They are Zapier REST hooks on the workspace's webhooks:

- Turning a Zap on adds a webhook endpoint (described "Zapier: <trigger>")
  for just that trigger's events, with Zapier's address. It shows under
  **Webhooks** with its deliveries like any other.
- Turning the Zap off deletes the endpoint. One already deleted by hand is
  fine.
- Zapier answers 410 Gone for a Zap that no longer exists; the worker then
  turns that endpoint off (any receiver can do this, see
  [webhooks.md](webhooks.md#delivery-and-retries)).
- The Program, Status and Change filters are applied in Zapier, so the
  endpoint gets every event of its types.
- While setting up a Zap, Zapier shows the workspace's newest real
  affiliates, commissions or payouts as samples, or a made-up one if there
  are none yet.

A workspace can have 20 endpoints, so 20 Zaps with instant triggers at a
time; the 21st says so.

## Developing

```bash
cd integrations/zapier
npm install
npm test                      # unit tests, no network
npx zapier-platform validate  # Zapier's own checks
```

`test/live.test.js` runs a whole Zap against a running server (connect,
Zap on, an affiliate applies, approve, find, Zap off); its header says how.

Publishing is done from this folder with `zapier-platform push`, by a
member of the company's Zapier developer account. The app is not in this
repository's pnpm workspace or CI: it has its own `package.json` and
lockfile, because Zapier builds it with npm.
