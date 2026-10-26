CREATE TABLE "queue_jobs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"name" text NOT NULL,
	"data" jsonb NOT NULL,
	"state" text DEFAULT 'created' NOT NULL,
	"policy" text DEFAULT 'standard' NOT NULL,
	"singleton_key" text,
	"start_after" timestamp with time zone DEFAULT now() NOT NULL,
	"keep_until" timestamp with time zone,
	"retry_count" integer DEFAULT 0 NOT NULL,
	"retry_limit" integer NOT NULL,
	"retry_delay" integer NOT NULL,
	"retry_backoff" boolean NOT NULL,
	"retry_delay_max" integer,
	"expire_seconds" integer NOT NULL,
	"locked_until" timestamp with time zone,
	"run_id" uuid,
	"delete_after_seconds" integer NOT NULL,
	"last_error" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"started_at" timestamp with time zone,
	"completed_at" timestamp with time zone,
	CONSTRAINT "queue_jobs_counts_check" CHECK ("queue_jobs"."retry_count" >= 0 and "queue_jobs"."retry_limit" >= 0 and "queue_jobs"."expire_seconds" > 0)
);
--> statement-breakpoint
CREATE TABLE "queue_schedule_runs" (
	"name" text NOT NULL,
	"minute" timestamp with time zone NOT NULL,
	CONSTRAINT "queue_schedule_runs_name_minute_pk" PRIMARY KEY("name","minute")
);
--> statement-breakpoint
CREATE TABLE "money_locks" (
	"workspace_id" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
CREATE TABLE "rate_limits" (
	"key" text PRIMARY KEY NOT NULL,
	"count" integer NOT NULL,
	"reset_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "money_locks" ADD CONSTRAINT "money_locks_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "queue_jobs_due_idx" ON "queue_jobs" USING btree ("name","start_after") WHERE "queue_jobs"."state" = 'created';--> statement-breakpoint
CREATE INDEX "queue_jobs_lease_idx" ON "queue_jobs" USING btree ("locked_until") WHERE "queue_jobs"."state" = 'active';--> statement-breakpoint
CREATE INDEX "queue_jobs_finished_idx" ON "queue_jobs" USING btree ("completed_at") WHERE "queue_jobs"."state" in ('completed', 'failed', 'cancelled');--> statement-breakpoint
CREATE UNIQUE INDEX "queue_jobs_exclusive_key" ON "queue_jobs" USING btree ("name",coalesce("singleton_key", '')) WHERE "queue_jobs"."policy" = 'exclusive' and "queue_jobs"."state" in ('created', 'active');--> statement-breakpoint
CREATE UNIQUE INDEX "queue_jobs_stately_key" ON "queue_jobs" USING btree ("name",coalesce("singleton_key", '')) WHERE "queue_jobs"."policy" = 'stately' and "queue_jobs"."state" = 'created';