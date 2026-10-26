-- pg-boss, the job queue before queue_jobs, kept its own schema; nothing uses it now.
DROP SCHEMA IF EXISTS "pgboss" CASCADE;
