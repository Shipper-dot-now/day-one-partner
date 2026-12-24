# Tracking referrals (for companies)

Modelled on how Rewardful, Tolt, FirstPromoter and Dub integrate: one script
on the site, and the referral handed to Stripe at checkout.

For instructions to give an AI coding tool, use the
[installable setup skill](../skills/day-one-partner-setup/SKILL.md).

## 1. Add the script to every page

On the marketing site and the app, in `<head>`:

```html
<script src="https://<api-domain>/t.js" data-key="<workspace id>" defer></script>
```

When a visitor arrives through an affiliate link (`?ref=jane` or `?via=jane`),
the script records the click with us and remembers the click's id for as long
as the program's cookie setting says (60 days by default), across subdomains.
Bots and repeat visits within the hour aren't counted as new clicks. The
visitor's IP reaches us only through the dashboard, which vouches for it
(see `docs/production.md`), and the public tracking endpoints are
rate-limited per visitor. If our
server can't be reached, the script keeps any existing referral and saves
the new visit with its time. Without a prior referral it can pass the code
itself for up to one day, the shortest possible cookie window. It retries
on a return visit, when the browser comes back online and when checkout
asks through `ready`. The program's rule applies in visit order. The cookie
expires from the original visit, even if recovery took several days. The
server records the click when it receives it, so a browser cannot backdate
a click for a sign-up. The original visit can only shorten eligibility for
the cookie, sign-up, offer and payment. The existing extra day for offers
and payments still applies. During a billing pause, the script keeps visits
pending under the same limits and retries after tracking resumes. If the
prior referral expires during the pause, the earliest pending visit still
within its first day can supply its code for the rest of that day. During
long outages it retains the first visit and up to 15 subsequent visits,
keeping the most recent ones.

For imported links, `data-referral-param` selects a campaign parameter on
the script. If it names a custom key such as `partner`, a link containing
`via` uses the normal built-in parameter checks instead. This lets a portal
link such as `?partner=bea&via=ada` credit Ada even when the pasted page
carried an old code. Keep `via` off legacy links that rely on a custom key.
A configured built-in key such as `deal` still takes priority.

"The referral" below is that click id (or code). On first-click programs a
later affiliate link doesn't replace a referral that's still live. The
script refreshes the checkout controls it decorated when another tab
changes the saved referral on the same origin or the window regains focus.

## 2. Pass the referral to Stripe

**Stripe Payment Links, Pricing Tables and Buy Buttons:** nothing to do. The
script adds the referral as `client_reference_id` automatically, and never
overwrites one you set. In a single-page app, call
`window.DayOnePartner.decorate()` after rendering new Stripe elements.

**Checkout Sessions or subscriptions created on your server:** read the
referral in the browser and send it to your backend:

```js
window.DayOnePartner.ready((referral) => {
  // e.g. include it in the request that creates the Checkout Session
});
```

Then set it on the Stripe object (omit it when there is no referral; Stripe
rejects an empty `client_reference_id`):

```js
await stripe.checkout.sessions.create({
  // ...
  // Keep your existing client_reference_id. Merge with any other metadata.
  ...(referral && { metadata: { dop_referral: referral } }),
});
```

If you already use `client_reference_id` for orders, keep it and set
`metadata.dop_referral` on the session. We try the reference first and use
the metadata if the reference identifies no eligible affiliate.

For customers or subscriptions created without Checkout, set
`metadata: { dop_referral: referral }` on the customer or the subscription.

### The referred customer's discount and program

A program can give referred customers a Stripe coupon. If every program
offers the same coupon, the Tracking page's example applies it whenever
there's a referral. When offers differ, including when some programs have
no coupon, look up the referral on your server before applying a discount.
The example also uses this lookup while the dashboard loads the programs.

```js
// On your server, before creating the Checkout Session:
const { program, coupon } = await fetch("https://<api-domain>/v1/track/offer", {
  method: "POST",
  body: JSON.stringify({ key: "<workspace id>", referral }),
}).then((response) => response.json());
// ...(coupon && { discounts: [{ coupon }] }),
```

`program` is the slug of the referring affiliate's program (its sign-up
page's address), for a pricing page that shows some programs a special
offer; both are null when the referral credits nobody (unknown, not an
approved affiliate, or a click past the cookie window). In the browser,
`await window.DayOnePartner.offer()` gives the same `{ program, coupon }`,
or null for a visitor no affiliate referred. Ask from your server when you
apply the coupon: a coupon the browser sends could be any coupon.

### Paddle or Polar

If your customers pay through Paddle or Polar (connected on the Payments
page; see `docs/payment-providers.md`):

- **Paddle buttons (`paddle_button`) and Polar checkout links:** nothing to
  do. The script sets the button's `data-custom-data` and adds
  `reference_id` to the link, and never replaces values you set.
- **Paddle.js:** pass the referral as custom data when opening the checkout;
  Paddle copies it to the subscription and every renewal:

  ```js
  Paddle.Checkout.open({
    // ...
    ...(referral && { customData: { dop_referral: referral } }),
  });
  ```

- **Polar checkouts created on your server:** set
  `metadata: { dop_referral: referral }` on the checkout.

The first sale credits the customer to that affiliate for good: later links
or checkouts through another affiliate don't move them. When two paid
sales arrive out of order, the earlier eligible sale wins by payment time.
For equal times the recorded credit stands. A pending one time Stripe
Checkout can claim the customer only when a positive payment succeeds. Manual and
imported credits keep their original boundaries.

A customer whose referral wasn't tracked can be credited by hand from the
affiliate's row ("Credit a customer", with their Stripe customer ID). Their
payments from that moment on earn; earlier ones never do. See
`docs/commissions.md`.

The script also emits a `dayonepartner:ready` event on `window` with
`event.detail.referral`.

## 3. Record sign-ups (recommended)

If people create an account before they pay, report each new account's
email with the referral it came with. A later payment whose Stripe email
matches is then credited to the affiliate, even when the person pays from
another device or browser and the checkout carries no referral. This is the
standard "lead" tracking of Rewardful, FirstPromoter and Dub.

### From your server (recommended)

Ad blockers and privacy settings stop some browser calls; a call from your
server always arrives. Send the referral the visitor's browser holds along
with the sign-up form (read it with `DayOnePartner.ready`, as for checkout),
then, right after the account is created, call this from your backend with
one of the workspace's API keys (made on the dashboard's **AI agents** page;
see [api.md](api.md)):

```js
if (referral) {
  await fetch("https://<api-domain>/v1/track/signup", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.DOP_API_KEY}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      key: "<workspace id>",
      email: user.email,
      referral,
    }),
  });
}
```

Keep the key on the server: it acts as the member who made it.

### Or from the browser

Call this in the browser right after an account is created, with its email:

```js
window.DayOnePartner.signup(user.email);
```

### How it's checked

- **What's stored:** a hash of the email, salted per workspace
  (`signupEmailHash`), against the click. Never the address.
- **What counts:** only a click the browser really made, through an approved
  affiliate, within the program's cookie window. One sign-up per click, and
  the first one for an address wins.
- **From your server:** a call with one of the workspace's API keys is
  trusted and recorded as it is. A key that isn't one of the workspace's
  answers 401 `invalid_api_key`, and nothing is recorded.
- **From a browser:** the call has no key, and anyone can send any email
  with a click id they made themselves, so an affiliate could otherwise
  claim people who sign up later. A browser's sign-up is recorded only when
  it's reported from the same internet connection as the click (compared as
  keyed hashes, never raw IPs; self-hosted, see `docs/visitor-ips.md`), or
  from a page on the company's website: one
  of its programs' website addresses or a subdomain of it (website
  `www.example.com` covers `example.com`, `app.example.com` and so on, from
  the browser's `Origin`). If your app lives on another domain than your
  program's website, browser sign-ups count only from the click's own
  connection. A call with no key from your server (no `Origin`, your
  server's IP) isn't recorded: add the key.
- **Review:** a sale credited through a browser's sign-up that came from
  another connection than the click (say, the visitor clicked on their
  phone and signed up at home) is held for the company's review instead of
  being approved by itself (see `docs/commissions.md`, "Fraud check").
  So is one whose customer first paid more than an hour before a browser
  reported the sign-up, or paid as a guest (no customer whose earlier
  payments could be checked). Sign-ups from your server are never held for
  any of this.
- **New customers only:** an affiliate who knows a customer's email could
  report it themselves, so a sign-up, from a browser or your server, never
  credits someone who paid you before the click, or more than a day before
  the sign-up was reported. We ask Stripe, Paddle or Polar when they first
  paid. Stripe checks include every page of matching customers and charges.
  Only positive captured funds count. A card authorization
  alone does not count, and a later refund does not erase a purchase. If the
  payment date cannot be verified, the sale waits for a retry. Paying first
  and making the account right after still counts. Saving a new sign-up queues
  a check of recent unmatched events for the same workspace, payment mode
  and email hash. The worker verifies payment history and applies the same
  review and refund rules. A late sign-up never moves an existing referral.
- **Daily cap:** either way, one affiliate's clicks are credited with at
  most 100 sign-ups a day; more aren't recorded.
- **When it credits:** a checkout, customer or invoice with no referral link
  and no affiliate discount code, whose email matches, within the program's
  cookie window of the sign-up. An email match before payment is provisional.
  A valid link, metadata referral or assigned discount code on the first paid
  Checkout takes priority over that match, even if its invoice arrived first.
  A later purchase cannot replace the first purchase's affiliate.
- **Endpoint:** `POST /v1/track/signup` with `{ key, email, referral }`, and
  `Authorization: Bearer <API key>` from a server. Apart from a refused key,
  it answers 204 either way, so it can't reveal who signed up or whether it
  was recorded.

## 4. Check your setup

The dashboard's overview has a **Check my setup** card. It confirms that:

- the script is running on your program's website (open your site once
  after adding it; see "Reporting in" below);
- Stripe (or Paddle or Polar) is connected and its sales are reaching us;
- referral clicks are being recorded;
- referred visitors become credited customers: once one is credited
  through a checkout, metadata, a sign-up or a discount code, this passes.
  It warns when recent Stripe checkouts still carry another platform's
  referral (FirstPromoter's `fprom_ref`, Tolt's `tolt_referral`), or when
  20 or more clicks in 30 days have credited nobody: the script records
  clicks, but only the checkout handing the referral to Stripe (or a
  recorded sign-up) credits a sale.

Each failed check links to the page where you fix it.

### Reporting in

The script tells `POST /v1/track/seen` (workspace key; the host comes from the
browser's `Origin`) that it's live, at most twice a day per browser. This
must cost next to nothing however busy a customer's site is, so:

- the API remembers each workspace and host in the `dop-state` KV namespace
  for a day (`apps/api/src/tracking/sighting-gate.ts`). A report for a host
  already remembered is answered from KV and never reaches Postgres, so a
  site's traffic doesn't keep the database awake. The first report for a host
  is recorded straight away, and `script_sightings.last_seen_at` is
  refreshed at most daily, well inside the 7 days after which the check calls
  the script stale. Without a KV binding (local development) every report is
  recorded, as before. A remembered host is answered before the rate
  limiter too, which counts requests in Postgres. KV caches a read for
  about a minute where it was made, so for the first minute after a host
  is first recorded some reports there still go to the database.
- the answer to a recorded or remembered host is `{ "backoffMs": 259200000 }`
  (3 days), and the script then stays quiet for that long, not just 12 hours.
  An unknown key or a full host list gets 204 and no backoff, and nothing
  is remembered for it: anyone can send any key or host, and remembering
  each would let them write to KV without end. Those reports are looked up
  in the database, under the rate limit.
