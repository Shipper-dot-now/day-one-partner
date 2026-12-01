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
- `prune-provider-events` (daily, 04:40 UTC) deletes `provider_events` rows
  (the raw payloads, the biggest table) once they are **processed more than
  180 days ago**, 500 rows a statement and up to 100 statements a run;
  a larger backlog carries over to the next day. It never deletes:
  - an event not processed yet: waiting, failing, or held for a workspace
    that hasn't paid (`held_at`); a held event's age counts from when it was
    processed after the workspace paid, not from when it arrived;
  - an event that a `ledger_entries`, `commissions` or `referrals` row
    points at (`provider_event_id`): that's the audit trail, and the ledger's
    append-only trigger forbids the update that `on delete set null` would
    make. Partial indexes on those columns keep the check cheap.

  Why 180 days is safe, by reader of `provider_events`: the billing usage
  recount and the daily billing run read the last 3 months plus 40 days
  after each (about 130 days); late referrals, refunds and disputes
  (`earnPastInvoices`, `applyEarlierTakeBacks`) and the Paddle and Polar
  equivalents look for events received days earlier, and only payments after
  a customer's referral earn anyway; imported customers' catch-up reads
  events since their cutover, within days of activating; the stuck-events
  job gives up after 30 days and leaves unprocessed rows alone; "Check my
  setup" counts and dates a workspace's events. Stripe redelivers an event
  for 3 days and its dashboard resends only the last 30, so the unique
  (provider, provider_event_id) key has done its job long before. Our own
  catch-up fetches (Stripe retains 30 days; Paddle and Polar start from the
  connection's last sync) never reach back that far.

On Cloudflare a cron trigger each minute fires what's due, touching the
database only when something is. The one schedule that is due every minute,
`stripe-key-sync-due`, is skipped from the `dop-state` KV note of when a
restricted-key connection is next due (see `docs/stripe-app.md`), so a
quiet system leaves the database alone between the quarter hours. Every 15 minutes it also tidies the queue
and runs anything a lost message missed. On Node the runner checks its
schedules every 15 seconds and tidies every minute.
