# Companies' own domains

A company can run its affiliate sign-up pages and its affiliates' portal
on its own address, such as `partners.acme.com`, with its name, logo and
colour in place of ours. One domain per
workspace; an owner or admin sets it under Workspace settings → Your own
domain.

## What the domain serves

The company's sign-up pages, and its affiliates' own portal:

- `/apply`: the company's programs (straight to the page when there is one).
- `/apply/{slug}`: a program's offer. Applying takes a name and an email,
  then a 6-digit code emailed to that address.
- `/dashboard`: the affiliate's portal for this company. They sign in with
  an emailed code and see their links, earnings, stats and payments with
  this company only, in its logo and colour.

Everything else on the domain redirects to `/apply`. Once the domain is
live, the sign-up link the dashboard shows (`signupUrl`) uses it.

### Signing in on a company's domain

A company controls its domain's DNS, and an affiliate's account spans every
company they promote. So the domain never holds a Day One Partner session,
and no password is ever typed there:

- **Codes, not passwords.** `POST /v1/sites/{hostname}/code` emails a
  6-digit code (15 minutes, 5 tries counted before each check and across
  new codes, after which none is sent until the last one expires, one use; a keyed hash is kept in
  `site_sign_in_codes`). It answers the same whether or not a code went
  out, so it can't reveal who promotes the company: codes go only to the
  company's affiliates, or to someone applying from a program's page.
- **A pass for one company.** `POST /v1/sites/{hostname}/session` trades
  the code for a signed pass (12 hours) naming the user, the workspace and
  the hostname. The page keeps it for the browser tab (sessionStorage). It
  opens only `GET /v1/sites/{hostname}/portal` and that company's stats; it
  is never a session on the dashboard, and removing the domain ends every
  pass issued on it.
- **Read-only.** Payout details serve every company an affiliate
  shares them with, so they're only set on the dashboard's address; the portal
  links there.
- **Applying proves the address first.** A new account is created only
  after its code is entered, with the email marked verified and no
  password; the affiliate can set one later on the dashboard with "Forgot
  password".

`apps/web/site-hosts.ts` enforces this at the dashboard Worker's entry: on
any host but the dashboard's, sign-in and every API path are refused
except the public reads (`GET /v1/sites/{hostname}`,
`GET /v1/programs/{slug}`, the logo) and the portal's calls above.

## Logo and colour

Under Workspace settings → Branding, an owner or admin can upload a logo
(PNG, JPEG or WebP, at most 200 KB; SVG is refused, as it can carry script)
and set one hex colour for the page's buttons. Both show on the company's
sign-up pages, on its own domain and on ours (`/join/{slug}`); the text on
the buttons is black or white, whichever reads on the colour.

The same colour fills the company's refer-a-friend page, its logo becomes
the browser tab's icon on its own domain, and its emails to affiliates
carry both (see `docs/email.md`).

They are kept in `workspace_brands` (the logo as base64, so there is no
file store) and travel with the public reads as `brand`. The logo is
served at `GET /v1/brands/{workspaceId}/logo`, checked by its first bytes
rather than its name. They need no own domain, so the card is offered on
every install, to owners and admins.

## How it works

Domains are custom hostnames in our Cloudflare zone (Cloudflare for SaaS).

1. `PUT /v1/workspaces/:id/custom-domain` takes a subdomain (a bare domain
   can't hold a CNAME), claims it in `custom_domains`, creates the custom
   hostname at Cloudflare (certificate validated over HTTP) and a Worker
   route `{hostname}/*` to the dashboard Worker.
2. The company adds one DNS record: `CNAME {hostname} → {cnameTarget}`.
3. `POST …/custom-domain/check` asks Cloudflare; once the hostname and its
   certificate are both active the domain is `active` and serves. Until
   then `problem` carries what Cloudflare is still waiting for.
4. `DELETE …/custom-domain` removes the route, the hostname and the row.

A hostname belongs to one workspace. Our own hostnames are refused.

## Setting it up (once per Cloudflare zone)

1. In the Cloudflare dashboard, on the zone the dashboard is served from:
   SSL/TLS → Custom Hostnames → enable Cloudflare for SaaS. The first 100
   hostnames are free; more are billed per hostname.
2. Add the fallback origin: a proxied DNS record, for example
   `AAAA customers 100::`, and set `customers.<zone>` as the fallback
   origin. This is also the CNAME target companies point at.
3. Create an API token with **SSL and Certificates: Edit** and **Workers
   Routes: Edit** on that zone.
4. Set, for the API (all three or none):

   | Setting | Value |
   |---|---|
   | `CUSTOM_DOMAINS_ZONE_ID` | the zone's ID |
   | `CUSTOM_DOMAINS_API_TOKEN` | the token |
   | `CUSTOM_DOMAINS_CNAME_TARGET` | the fallback origin, e.g. `customers.dayonepartner.com` |

   The deploy adds `CUSTOM_DOMAINS_WORKER` (the stage's dashboard Worker)
   and gives the dashboard Worker `WEB_URL`, which is how it tells a
   company's domain from its own address. Without these settings the
   dashboard doesn't offer own domains.

Custom hostnames only reach a stage served from the zone, so they work on
production and on staging with `APP_DOMAIN`, not on `workers.dev` previews.
