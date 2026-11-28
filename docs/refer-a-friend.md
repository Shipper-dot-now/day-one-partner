# Refer-a-friend inside your app (for companies)

Put your referral page inside your own product, so every signed-in customer
can share a link without leaving your app or creating an account with us.

It takes two pieces: your **server** signs a short-lived token saying which
customer is looking, and your **page** frames ours with that token.

## 1. Create the embed secret

In the dashboard, open **Refer-a-friend** and click **Create secret**. It's
shown once: store it on your server as `DOP_EMBED_SECRET`, like any API key.
Never send it to the browser.

**Replace secret** makes a new one. The old secret and every page already
open with it stop working at once, so update your server straight after.

## 2. Sign a token on your server

When a signed-in customer opens your "Refer a friend" page, sign an HS256 JWT
with the secret:

```js
// npm install jose
import { SignJWT } from "jose";

const secret = new TextEncoder().encode(process.env.DOP_EMBED_SECRET);

const token = await new SignJWT({
  sub: customer.id,      // their id in your app; must never change
  email: customer.email,
  name: customer.name,   // optional
})
  .setProtectedHeader({ alg: "HS256" })
  .setIssuedAt()
  .setExpirationTime("10m")
  .sign(secret);
```

| Claim   | Required | Notes |
| ------- | -------- | ----- |
| `sub`   | yes      | Your id for the customer. The same `sub` is always the same promoter, even if their email changes. |
| `email` | yes      | Where we'd reach them, and how they can later claim a Day One Partner account. |
| `name`  | no       | Shown on your Affiliates page and used for their referral code. Defaults to the start of their email. |
| `exp`   | yes      | An hour from now at most; tokens that live longer are refused. Mint a fresh one on every page load. |

Any JWT library works; it's plain HS256.

## 3. Show the page in your app

```html
<iframe
  src="https://<dashboard-domain>/embed/<program sign-up address>?token=TOKEN"
  title="Refer a friend"
  style="width: 100%; height: 720px; border: 0"
></iframe>
```

The dashboard's Refer-a-friend page shows this snippet with your address
filled in.

## What your customers get

- On their first visit they become an **approved** promoter in your program,
  even if new affiliates normally wait for approval: you vouched for them. If
  you had rejected or suspended them before, that stands.
- Their referral link with its QR code (PNG or SVG), a builder for links to
  any page of your site, your ready-made posts with their link filled in,
  what they've earned, and their clicks, referred customers and conversion
  rate.
- They never sign up or sign in. If they want our full promoter portal later,
  they can use "Forgot password" with the email you sent.

## From your server, without the page

To give every customer a referral link the moment they sign up, and show it
anywhere in your own app, enroll them from your server with an
[API key](api.md):

```bash
curl -X POST \
  https://app.dayonepartner.com/v1/workspaces/$WORKSPACE_ID/programs/$PROGRAM_ID/affiliates \
  -H "Authorization: Bearer dop_api_…" \
  -H "Content-Type: application/json" \
  -d '{ "externalId": "user_123", "email": "jane@example.com", "name": "Jane" }'
```

```json
{ "id": "…", "status": "approved", "code": "jane", "link": "https://acme.com/?via=jane" }
```

`externalId`, `email` and `name` mean what `sub`, `email` and `name` mean in
the token above, and the customer becomes the same approved promoter the
page would make: opening the page later with the same id shows this
membership. Sending the same `externalId` again returns the same affiliate,
so a retry is safe. They get no email. `code` and `link` are `null` for a
customer you rejected or suspended.

## Security

- **Only your site can frame the page.** We allow your program's website and
  its subdomains (`acme.com`, `app.acme.com`); any other site gets a blank
  frame.
- **The token leaves the address at once.** The page removes it from the
  URL as soon as it loads and never sends a Referer, then works from a pass
  held in memory (no cookies). A pass only shows that one customer's
  membership in your program, expires after two hours, never signs anyone in
  to Day One Partner, and ends when you replace the secret.
- **Existing accounts decide for themselves.** If the email you send already
  belongs to a Day One Partner account, your page still works, but your
  program only shows in that person's portal once they accept it there.
