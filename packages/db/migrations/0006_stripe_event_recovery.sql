ALTER TABLE "stripe_connections" ADD COLUMN "events_recovery_cursor" text;--> statement-breakpoint
ALTER TABLE "stripe_connections" ADD COLUMN "events_recovery_ready" boolean DEFAULT false NOT NULL;