# Webhooks

A company can send its program's events to its own systems (or Zapier,
see [zapier.md](zapier.md), or a Slack channel, see [slack.md](slack.md)):
each endpoint it adds under **Settings → Webhooks** gets a signed JSON
`POST` for every event it subscribed to. Owners and admins manage
endpoints, in the dashboard, through the API
(`/v1/workspaces/{workspaceId}/webhooks`) or through an agent's MCP tools.

## Events

| Type | Sent when | `data` |
| --- | --- | --- |
| `affiliate.created` | Someone applies on the sign-up page, or joins through the refer-a-friend embed. Not for imported affiliates. | Affiliate |
| `affiliate.updated` | The company approves, rejects or suspends them (or the embed approves a pending applicant), or sets or removes their custom rate | Affiliate |
| `commission.created` | A referred payment earns a commission (from Stripe, Paddle or Polar, the daily or hourly catch-up, or an imported customer's catch-up) | Commission |
| `commission.updated` | A held commission is approved or rejected, adjusted by hand, refunded or disputed (and when a refund or dispute is undone), or an imported customer's catch-up hold clears | Commission, with `change` |
| `payout.paid` | A payout is marked paid (one event per payout in a batch) | Payout |
| `payout.returned` | A paid payout is marked as come back | Payout |
| `payout.cancelled` | A pending payout is cancelled | Payout |
| `webhook.test` | Someone presses **Send test event** (only that endpoint, even when off) | `{ message, endpointId }` |

An endpoint with no event types gets every event, including ones added
later. A commission becoming due when its hold period ends is not an
event: nothing is written then.

`data` is the object as the API returns it now, after the change:
`Affiliate` as in the affiliate list, `Commission` as in the commission
list (`net` and `status` include the change), `Payout` as in a payout
batch, each with its `programId` added (affiliates and commissions).
Money is a string of minor units with its currency, never a float:
`{ "amount": "1500", "currency": "USD" }` is $15.00.

`commission.updated` also says why, in `data.change`:

| `change` | Sent when |
| --- | --- |
| `reviewed_approved` | The company approved a held commission |
| `reviewed_rejected` | The company rejected a held commission (`net` is now zero) |
| `adjusted` | The company adjusted it by hand, up or down |
| `refunded` | Stripe refunded some or all of the payment |
| `disputed` | The customer's dispute took the money back |
| `refund_reversed` | A refund failed or was canceled, so the money came back |
| `dispute_reinstated` | The company won the dispute |
| `superseded` | An earlier payment by the customer arrived late and earned instead (`net` is now zero) |
| `catchup_cleared` | An imported customer's catch-up finished, so the commissions it held are clear |

Values may be added; treat one you don't know as a plain update. The
change is decided by whoever wrote it: `packages/queue`'s
`emitCommissionEvent` takes it from the review, adjustment, refund,
dispute, earning and catch-up code.

## The request

```http
POST /your/endpoint HTTP/1.1
Content-Type: application/json
User-Agent: DayOnePartner-Webhooks/1
webhook-id: 019a5c4e-8f0b-7c55-b0d4-2f8e7d9b1a33
webhook-timestamp: 1794031419
webhook-signature: v1,K5oZfzN95Z9UVu1EsfQmfVNQhnkZ2pj9o9NDN/H/pI4=

{
  "id": "019a5c4e-8f0b-7c55-b0d4-2f8e7d9b1a33",
  "type": "commission.created",
  "createdAt": "2026-11-07T08:10:19.000Z",
  "workspaceId": "org_…",
  "livemode": true,
  "data": { "id": "…", "programId": "…", "status": "pending", … }
}
```

`id` (and `webhook-id`) stays the same on every retry of one delivery:
store it and ignore repeats. Deliveries can arrive out of order; use the
object in `data` as the latest state only if it's newer than what you
have. `livemode` is the commission's or payout's Stripe mode; affiliate and
test events carry the app's own.

## Verifying signatures

Requests follow [Standard Webhooks](https://www.standardwebhooks.com/).
The secret (`whsec_…`, shown once when the endpoint is added or its secret
rolled) is base64 after its prefix; the signature is the base64
HMAC-SHA256 of `{webhook-id}.{webhook-timestamp}.{raw body}` with those
bytes as the key. Check it against the **raw** body, before parsing, and
refuse timestamps more than five minutes off. Any Standard Webhooks
library does this (`npm install standardwebhooks`):

```js
import { Webhook } from "standardwebhooks";

const wh = new Webhook(process.env.DOP_WEBHOOK_SECRET); // "whsec_…"
app.post("/day-one-partner", express.raw({ type: "application/json" }), (req, res) => {
  const event = wh.verify(req.body, req.headers); // throws if invalid
  res.sendStatus(204);
  handle(event);
});
```

Or by hand, in Node:

```js
import { createHmac, timingSafeEqual } from "node:crypto";

function verify(secret, headers, rawBody) {
  const id = headers["webhook-id"];
  const timestamp = Number(headers["webhook-timestamp"]);
  if (Math.abs(Date.now() / 1000 - timestamp) > 300) return false;
  const key = Buffer.from(secret.replace(/^whsec_/, ""), "base64");
  const expected = createHmac("sha256", key)
    .update(`${id}.${timestamp}.${rawBody}`)
    .digest();
  return headers["webhook-signature"].split(" ").some((signature) => {
    const given = Buffer.from(signature.replace(/^v1,/, ""), "base64");
    return given.length === expected.length && timingSafeEqual(given, expected);
  });
}
```

Rolling a secret replaces it at once: everything sent afterwards,
retries included, is signed with the new one.

## Delivery and retries

Each event becomes one `webhook_deliveries` row per endpoint, written in
the same transaction as the change it reports, with a `webhook-delivery`
job (`docs/jobs.md`): a change that rolls back sends nothing, and a
workspace without endpoints costs one query per event.

- Answer with any **2xx** within **10 seconds**: the delivery is
  `delivered`. Do slow work after answering.
- A timeout, connection error, **408**, **429** or **5xx** is retried:
  eight tries in all, 10 minutes after the first and doubling (at most
  8 hours apart), about 19 hours in all. Then it's `failed`.
- Any other answer (other 4xx, or a **3xx**: redirects are never followed)
  fails at once.
- **410 Gone** fails at once and also turns the endpoint off: the receiver
  is saying the address is finished (Zapier does this for a Zap that no
  longer exists). Turn it back on to send there again.
- Turning an endpoint off stops its pending retries; deleting it removes
  it and its log.

The dashboard and `GET …/webhooks/{endpointId}/deliveries` show the
latest 50 deliveries with their status, attempts, last HTTP status and a
short error; response bodies are never stored. Finished deliveries are
deleted after 30 days.

## Which addresses

An endpoint must be `https`, with a domain name: IP addresses, `localhost`,
single-label hosts and `.local`, `.localhost`, `.internal`, `.home.arpa`
and `.lan` names are refused (422), as are addresses with a username,
password or `#fragment`. When an endpoint is saved, names are checked as
written, not resolved.

At delivery:

- **On Cloudflare Workers** (the hosted service), deliveries use the
  platform's `fetch`, which can't reach private networks.
- **On Node** (local development and self-hosting), the worker may sit
  inside a private network, so `apps/worker/src/webhooks/node-egress.ts`
  resolves the name itself for each delivery and refuses it (a failed
  attempt, "resolves to a private or reserved address") if any address it
  gives is loopback, private, link-local (cloud metadata included),
  carrier-grade NAT, multicast, reserved or documentation space, in IPv4
  or IPv6, including IPv6 forms that carry an IPv4 address (`::ffff:…`,
  NAT64, 6to4). The connection then goes to the checked address itself,
  so a name that answers differently a moment later (DNS rebinding) can't
  swap it. Redirects are never followed.

To try an endpoint on your machine, expose it through a tunnel with a
public https address.

## Code

- Event types, URL rules, signing: `packages/core/src/webhook-*.ts`
- Sending on Node, public addresses only: `apps/worker/src/webhooks/node-egress.ts`
- Tables: `packages/db/src/schema/webhooks.ts`
- Emitting (`emitWebhookEvent` and per-object helpers) and the event
  objects: `packages/queue/src/webhook*.ts`
- Routes: `apps/api/src/routes/webhooks.ts`; MCP tools:
  `apps/api/src/mcp/webhook-tools.ts`
- Sending: `apps/worker/src/webhooks/`
- Dashboard: `apps/web/components/webhooks/`

To add an event, add its type to `WEBHOOK_EVENT_TYPES` and call the
matching `emit…Event` helper inside the writer's transaction, after its
change; pass the API's job queue (`deps.boss`) so the worker wakes at once
(inside a worker job, leave it out).
