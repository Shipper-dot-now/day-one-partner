# Visitors' IP addresses

Sign-in rate limits, click de-duplication, the self-referral check and the
same-connection check on browser sign-ups (`docs/tracking.md`) all need each
visitor's real IP. Where it comes from depends on how the app runs.

## On Cloudflare (hosted)

Browsers reach the API Worker directly, and the IP is read from
`cf-connecting-ip`, which Cloudflare writes itself and replaces if a caller
sends one. Nothing to set. `TRUSTED_PROXY_HOPS` isn't used there.

## On Node (self-hosted, local development)

API calls go through the dashboard, which passes the visitor's IP to the API
with `PROXY_SECRET`. The API never believes an address sent to it any other
way.

The dashboard reads the address from `X-Forwarded-For`. Anyone can write
that header, and each proxy only adds to its end, so the address is counted
from the right: set `TRUSTED_PROXY_HOPS` on the dashboard (`web`) to the
number of reverse proxies of your own in front of it.

- `TRUSTED_PROXY_HOPS=0` (the default): no address is believed. Rate limits
  and click de-duplication then can't tell visitors apart, and browser
  sign-ups count only from the company's own site (or with an API key from
  your server). Right only when nothing but you can reach the dashboard.
- `TRUSTED_PROXY_HOPS=1`: one reverse proxy (Caddy, nginx, Traefik) in front,
  the usual production setup. Its last entry is the address that reached
  the proxy; anything a caller put before it is ignored.
- `TRUSTED_PROXY_HOPS=2`: say, a CDN in front of your proxy, both adding to
  the header.

Set it to the real number. Too high, and a caller can choose their own
address by sending `X-Forwarded-For`; too low, and every visitor looks like
your proxy.

Behind Cloudflare's proxy on your own server, Cloudflare adds one entry and
your proxy another, so `2`, as long as the server only accepts connections
from Cloudflare.
