# Transactional email

The API queues account verification, password resets, workspace invitations and
affiliate approval notifications in Postgres. Sign-in email addresses cannot be
changed. The worker renders a shared template and sends it through Encharge.
Both processes must use the same database, and the worker must be running for
delivery.

## Configuration

Set these on the worker only. The API does not need provider credentials.

| Variable | Value |
| --- | --- |
| `EMAIL_TRANSPORT` | `encharge` (default), `smtp` (where the worker runs on Node, as in self-hosting), or `preview` for local development and tests |
| `ENCHARGE_API_KEY` | Encharge's transactional email API key from the account settings, not its Ingest write key |
| `SMTP_URL` | SMTP mode: `smtp://user:pass@host:587`, or `smtps://` for TLS from the start |
| `EMAIL_FROM_ADDRESS` | A sender address verified in the Encharge account, or one your SMTP server may send from |
| `EMAIL_FROM_NAME` | Sender name; defaults to `Day 1 Partner` |
| `WEB_URL` | The dashboard's origin, for links in notification emails (the API's value) |

## Emails in a company's name

Emails to an affiliate about one company's program are sent in that
company's name: approved, commission earned, payment sent, and the code
for its own portal. They carry a `sender` (from `companyEmails` in
`@dop/db`): the sender's display name is the company's (the address stays
`EMAIL_FROM_ADDRESS`), the top of the email shows its logo or name, the
button takes its colour, and the footer says "Sent for {company} by Day One
Partner". Their link goes to the company's own portal
(`https://{domain}/dashboard`) once its domain serves, else to ours
(`/portal`). Emails about a person's own account (verification, password,
payout details) and to a company's team stay in our name.

Encharge mode requires the API key and sender address at startup, and SMTP
mode its URL and sender address. Production rejects preview mode. SMTP is
only offered by the worker's Node entry (`src/index.ts`, through
`src/smtp-email.ts`): Workers can't open SMTP connections, so the
Cloudflare deploy keeps using Encharge. Configure the sender domain in Encharge before enabling
delivery. There are no account flows or hosted templates to provision; the
application sends its rendered HTML directly to the
[transactional email endpoint](https://docs.encharge.io/transactional-email-api/reference).
The API key goes in `X-Encharge-Token`, never a URL.

For local development, copy `EMAIL_TRANSPORT=preview` from `.env.example` into
`.env.local` and run both the API and worker. Previews appear under the repository's
gitignored `.logs/emails/` directory. The worker logs the HTML file path, which
you can open in a browser. It also writes a text copy. The directory uses mode
`0700` and files use `0600`. These files contain usable account links; delete
them when finished. Preview mode never calls Encharge.

## Templates and new messages

`packages/email` owns the typed `Email` contract, runtime schema, shared layout
and template copy. Templates use the dashboard's warm paper and ledger green,
with inline styles and a text alternative for previews/tests. Encharge accepts
only one content format per request, so provider delivery uses HTML with a
visible fallback link. User names, workspace names and URLs are HTML escaped.

To add a message, add a named variant to `emailSchema` in `message.ts`, implement
its copy in `templates.ts`, and add a rendering test. Call `enqueueEmail` from
`@dop/queue`. When the caller also writes application data, enqueue inside that
transaction with `{ db: transactionDb(tx) }`. Keep provider I/O in the worker.
Messages a company writes itself (announcements, below) carry their own
link to stop them; the transport still disables Encharge's unsubscribe
checks, so that link is the only opt-out and must stay in that template.

## Affiliate approvals

New auto-approved applications and manual approvals queue a notification for the
affiliate. The message links to `/portal`, where they can find their referral
link. Repeated applications or approval requests do not create another message.
Approving a previously rejected or suspended affiliate sends a new notification.
Pending applications, rejections and suspensions do not send email.

Approval changes, referral-code creation and notification enqueue share the same
database transaction. If enqueue fails, the request fails and its changes roll
back; retrying can complete the approval. Notification jobs have a seven-day
delivery deadline. The portal link itself does not expire.

## Program and payout notifications

| Email | To | Sent |
| --- | --- | --- |
| New application | The workspace's owners and admins | When someone applies to a program that needs manual approval |
| Commission earned | The promoter | Every 15 minutes, one email per promoter and program covering the sales since the last one. Not for a program whose **Commission emails** setting is off: its commissions are marked handled with no email, so turning it on later doesn't announce them |
| Payout sent | The promoter, at their account email | When the company marks their payout paid |
| Program moved | Each approved affiliate a switched import brought in, once per person | When the company clicks "Tell your affiliates" on the finished import (see `docs/migrations.md`): from the company, with its portal link |
| Announcement | Each approved affiliate of every program, or of one, once per person | When an owner or admin sends one from **Announcements** (or an agent, with `send_announcement`): from the company, with its portal link and a link to stop them |
| Payouts due | The workspace's owners and admins | Daily at 09:00 UTC, at most once a week, while promoters are ready to be paid |

The API queues the first and third in the transaction that makes the
change, like approvals. The worker sends the other two from scheduled jobs:
each commission is marked as announced, and each reminder recorded, in the
same transaction that queues its email, so nothing is sent twice. A held
commission is announced once the company approves it; commissions older than
a week when they become announceable are skipped, so backfills don't flood
inboxes. These links don't expire, so the emails don't mention an expiry.

The worker needs `WEB_URL`, the dashboard's origin (the API's value), for
the links in these emails.

## Announcements

A company's owners and admins write a subject and plain-text message on
the **Announcements** page and send it to the approved affiliates of every
program, or of one. Someone in two programs gets one email. "Send me a
test" emails the sender alone and records nothing. Real sends are limited
to 3 a day per workspace, tests to 10 an hour, so the feature can't be used
to spam.

Sending records the announcement (with its recipient count) and queues its
first page in one transaction. The worker's `announcement-send` job emails
50 people a page and queues the next page in the same transaction, like
"Tell your affiliates", so a retried page never emails anyone twice.

Every announcement ends with "Stop emails like this from {company}". Its
link goes to `/unsubscribe?token=…` on our dashboard, with a token kept per
person and company (`announcement_subscriptions`, made the first time
they're sent one, the same in every later email). Opening the page changes
nothing, since mail scanners open links; the person presses "Stop these
emails", and can start them again from the same page. A stopped person is
left out of the count and of every later send. It stops only that
company's announcements: emails about their own earnings and payouts keep
coming.

## Delivery and failures

Better Auth callbacks await durable enqueue. Better Auth owns its account and
invitation writes, so those writes and the email job are separate transactions.
The required-email plugin propagates enqueue failures that Better Auth normally
catches in its task runner. An enqueue error fails the request with HTTP 503,
but the account, reset record or invitation
may already exist. Users can request verification/reset again or resend an
invitation. A successful API response means queued, not delivered.

Each job gets at most 12 retries, with exponential backoff starting at 30 seconds
and capped at five minutes. Requests time out after ten seconds. Provider HTTP
errors and network failures are retried; inspect failed jobs and fix credentials
or sender settings when failures persist. Logs include job ID, template, attempt
and safe HTTP status, never recipient, links, HTML, API keys or provider bodies.

A new account confirms its email with a 6-digit code (Better Auth's email
OTP plugin): it has no session until it does, and signing in unconfirmed
sends a new code. The email also carries a link to the code page with the
code after `#`, which browsers never send to a server; the page fills it in
and drops it from the address, and the person still presses Continue, so a
mail scanner opening the link can't use the code up. Codes last 10 minutes,
allow 5 tries, and are stored hashed. Reset links last one hour; invitations
last 48 hours.
Jobs carry the actual token or invitation expiry. The worker skips links with
30 seconds or less remaining, and pending-job retention ends at link expiry.
Approval jobs use the same cutoff against their delivery deadline.
Completed jobs are eligible for cleanup after one hour. Queue data and local
previews contain bearer links, so restrict database and filesystem access.

Delivery is at least once. Encharge's documented endpoint offers no idempotency
key: a timeout after acceptance or a worker crash before job completion can
produce a duplicate email. Reset tokens remain single use, and Better Auth
enforces verification/invitation validity. Provider acceptance does not prove
inbox delivery; use Encharge's delivery reporting to investigate bounces.

## Inspect and retry failed delivery

Use the operator command after fixing the cause of delivery failure:

```sh
pnpm --filter @dop/worker email:jobs list
pnpm --filter @dop/worker email:jobs retry <job-id>
```

The command reads `.env.local` and connects using `DATABASE_URL_DIRECT` when
set, otherwise `DATABASE_URL`. It needs database access only; it does not start
the worker or require Encharge credentials. Run the worker separately to deliver
the retried message.

`list` shows failed email jobs only. Output contains job ID, template, state,
attempt count and delivery deadline. Malformed payloads show an invalid template
and no deadline. Recipients, names, links, message bodies and provider failure
output are omitted.

`retry` accepts one job ID and grants one additional attempt only when the job
is failed, its payload is valid, and both its delivery deadline and queue
retention have more than 30 seconds left. It preserves the existing payload,
link expiry and retention. The result records that retry was requested; the
worker may already have picked it up by the time the command finishes. Repeating
the command while the job is queued, running or complete does not add attempts.

Expired messages must use the original verification, reset or invitation flow
to obtain a fresh link. Jobs already removed by queue cleanup cannot be
retried. Retry can produce a duplicate if the provider accepted the original
message before its delivery attempt failed; delivery remains at least once.
