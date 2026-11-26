# Companies' own domains

A company can show its affiliate sign-up pages on its own address, such as
`partners.acme.com`, with its company name in place of ours. One domain per
workspace; an owner or admin sets it under Workspace settings → Your own
domain.

## What the domain serves

Only the public sign-up pages:

- `/apply`: the company's programs (straight to the page when there is one).
- `/apply/{slug}`: a program's offer, with links to create an account or
  sign in.

Everything else on the domain redirects to `/apply`. Once the domain is
live, the sign-up link the dashboard shows (`signupUrl`) uses it.

Promoters still create their account, sign in and see their earnings on the
dashboard's address. A company's domain never holds a session: the company
controls its DNS, so a session there could be captured by pointing the
domain elsewhere, and a promoter's account spans every company they
promote. `apps/web/site-hosts.ts` enforces this at the dashboard Worker's
entry: on any host but the dashboard's, sign-in and every API path are
refused except the two public reads the pages make (`GET /v1/sites/{hostname}`
and `GET /v1/programs/{slug}`). Putting the promoter portal on the company's
domain would need sessions limited to that one company first.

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
