# Google sign-in

"Continue with Google" appears on the sign-in and sign-up pages when the API
has `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET`. Without them the dashboard
offers email and password only, so each environment can switch it on
independently. PR previews always run without it: Google only returns to
callback URLs registered in advance, which a per-PR domain can't be.

## How it works

1. The button asks the API (`POST /api/auth/sign-in/social`, through the
   dashboard's domain) for Google's sign-in URL and sends the browser there,
   with Google's account picker shown every time.
2. Google returns to `https://<web-domain>/api/auth/callback/google`, which
   the dashboard forwards to the API like every other auth route, so the
   session cookie is set on the dashboard's own domain.
3. A new email creates an account and lands on onboarding. An email that
   already has a password account joins it only if that account's email is
   verified: otherwise anyone could register someone else's address with a
   password and inherit their Google sign-in later. The person is told to sign
   in with their password instead.
4. Any failure returns to `/sign-in?error=<code>`, which explains it in plain
   language. Google's tokens are encrypted at rest; we only use Google to
   confirm who someone is.

## One-time setup

In the [Google Cloud console](https://console.cloud.google.com/), in a project
for Day One Partner:

1. **Google Auth Platform → Branding**: app name "Day One Partner", support
   email, logo, and the dashboard's domain under authorised domains.
2. **Audience**: External, then publish the app. The scopes we request
   (`openid`, `email`, `profile`) don't need Google's app review.
3. **Clients → Create client → Web application**:
   - Authorised JavaScript origins: each dashboard origin, e.g.
     `https://app.dayonepartner.com`, the staging dashboard, and
     `http://localhost:3000`.
   - Authorised redirect URIs: the same origins followed by
     `/api/auth/callback/google`.

   Prefer one client for production and another for staging and local
   development, so a leaked development secret can't touch production.
4. Put the client's ID and secret in each stage's env file as
   `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` (`docs/deploying.md`;
   locally, in `.env.local` or Phase). Set both or neither: the API refuses
   to start with one.
