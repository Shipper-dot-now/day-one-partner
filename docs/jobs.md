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

On Cloudflare a cron trigger each minute fires what's due, touching the
database only when something is. The one schedule that is due every minute,
`stripe-key-sync-due`, is skipped from the `dop-state` KV note of when a
restricted-key connection is next due (see `docs/stripe-app.md`), so a
quiet system leaves the database alone between the quarter hours. Every 15 minutes it also tidies the queue
and runs anything a lost message missed. On Node the runner checks its
schedules every 15 seconds and tidies every minute.
