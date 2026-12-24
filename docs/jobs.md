# Background jobs

Jobs are rows in Postgres (`queue_jobs`), in the same database as the data
they act on, so a job and its data are written in one transaction:

```ts
await db.transaction(async (tx) => {
  // ...write the data...
  await queue.send(jobs.usageRecount.name, data, { db: transactionDb(tx) });
});
```

Every job type is declared once in `packages/queue/src/definitions.ts`, with
its payload schema and settings: retries and back-off, how long a run may
take, how long a finished job is kept, and its policy:

| Policy | At most |
| --- | --- |
| `standard` | No limit |
| `exclusive` | One waiting or running job per key (`singletonKey`) |
| `stately` | One waiting job per key, and only one runs at a time |

## Running

Jobs are claimed with `FOR UPDATE SKIP LOCKED`, so two runs never take the
same one. A claimed job holds a lease; long jobs renew it with a heartbeat.
A run whose lease lapses (a crash, a lost connection) is retried, and each
claim has its own `run_id`, so a run that overran can't finish or fail a
newer one.

A failed run is retried after `retryDelay` seconds, doubling with
`retryBackoff` up to `retryDelayMax`, until `retryLimit`; then it stays
`failed` for investigation. A job with `keepUntil` (emails) is cancelled if
it hasn't started by then.

Two things run jobs, sharing the same job types (`registerJobs`) and the
same claiming:

- **Deployed, on Cloudflare** (`createJobDispatcher`, in
  `apps/worker/src/cloudflare.ts`). Nothing polls. Queuing a job sends a
  message to the `dop-jobs` queue, delayed until the job is due, and that
  message wakes the worker to run every due job. A failed run's retry sends
  its own delayed message. Messages carry no data, so a lost or repeated
  one never loses or repeats a job.
- **Locally, on Node** (`createJobRunner`, for `pnpm dev` and the
  end-to-end tests), which polls each job type.

## Matching a payment made before signup

A new signup queues `signup-match` in the same transaction. The job carries
the signup ID and mode. It checks processed events for the same workspace
and email hash received since one day before signup, 25 at a time. Unmatched events keep
the workspace salted hash because Paddle supplies the email only during
customer lookup. The raw payload and processing timestamp stay intact.
The worker verifies history outside the transaction and checks ownership,
eligibility and existing credit under the workspace money lock before
running the sale handlers. A failed lookup retries with the provider event
retry settings. The daily stuck event check also retries up to 500 failed
signup jobs created in the past 30 days. Each gets one more attempt with
its saved position. It does not reopen the processed payment.

## Schedules

`runner.schedule(schedule(name, cron))` queues a job when its cron
expression (UTC, five fields) matches. Each minute is claimed once in
`queue_schedule_runs`, so a schedule never fires twice for one minute.
The queue is also tidied regularly (`maintainQueue`): lapsed runs are
retried, jobs past `keepUntil` cancelled, and finished jobs deleted after
their keep time.

### Pruning

Free workspaces must cost close to nothing, so what only grows is pruned:

- `prune-rate-limits` (hourly) deletes ended rate-limit windows.
- `prune-webhook-deliveries` (daily) deletes finished deliveries after 30 days.
- `prune-provider-events` (daily, 04:40 UTC) deletes old `provider_events`
  rows (the raw payloads) that nothing will read again: **processed more
  than 180 days ago, and of a type no code reads**. Most of what a provider
  sends is like that (`invoice.updated`, `payment_intent.created`,
  `customer.subscription.updated`), and it is most of the table. 500 rows a
  statement and up to 100 statements a run; a larger backlog carries over
  to the next day. Each statement starts after the last row deleted, so a
  run walks the old rows once however many are kept, and it stops when its
  run is ending.

  It never deletes:
  - an event of a type some code reads: every type a handler acts on
    (`handlersFor`), and the refund and dispute families late take-backs
    are found by (`refund.%`, `charge.dispute.%`). Those are what
    `earnPastInvoices`, `earnPastSales`, `applyEarlierTakeBacks`, an
    imported customer's catch-up and the billing recount read, whatever
    the event's age, so no commission, refund, referral or bill can come
    out differently for a pruned event. A provider sending a pruned event
    again changes nothing either: no handler acts on its type;
  - a processed billing hold whose monthly fee check is still pending;
  - an event not processed yet: waiting, failing, or held for a workspace
    that hasn't paid (`held_at`); a held event's age counts from when it was
    processed after the workspace paid, not from when it arrived;
  - an event that a `ledger_entries`, `commissions` or `referrals` row
    points at (`provider_event_id`): that's the audit trail, and the ledger's
    append-only trigger forbids the update that `on delete set null` would
    make. Partial indexes on those columns keep the check cheap;
  - each workspace's newest event, which "Check my setup" dates it by.

  A new reader of stored events must read only types that are kept: give
  the type a handler, or add its family to `READ_AGAIN` in
  `apps/worker/src/stripe-events/prune.ts`.

On Cloudflare a cron trigger each minute fires what's due, touching the
database only when something is. The one schedule that is due every minute,
`stripe-key-sync-due`, is skipped from the `dop-state` KV note of when a
restricted-key connection is next due (see `docs/stripe-app.md`), so a
quiet system leaves the database alone between the quarter hours. Every 15 minutes it also tidies the queue
and runs anything a lost message missed. On Node the runner checks its
schedules every 15 seconds and tidies every minute.
