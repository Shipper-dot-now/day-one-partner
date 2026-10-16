# Tracking referrals (for companies)

Modelled on how Rewardful, Tolt, FirstPromoter and Dub integrate: one script
on the site, and the referral handed to Stripe at checkout.

## 1. Add the script to every page

On the marketing site and the app, in `<head>`:

```html
<script src="https://<api-domain>/t.js" data-key="<workspace id>" defer></script>
```

When a visitor arrives through an affiliate link (`?ref=jane` or `?via=jane`),
the script remembers the referral for 60 days, across subdomains.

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
  ...(referral && { client_reference_id: referral }),
  ...(referral && { metadata: { dop_referral: referral } }),
});
```

For subscriptions created without Checkout, use
`metadata: { dop_referral: referral }` on the subscription.

The script also emits a `dayonepartner:ready` event on `window` with
`event.detail.referral`.
