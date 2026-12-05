ALTER TABLE "signups" ADD COLUMN "ip_hash" text;--> statement-breakpoint
ALTER TABLE "signups" ADD COLUMN "other_connection" boolean DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX "signups_workspace_created_idx" ON "signups" USING btree ("workspace_id","created_at");