CREATE TABLE "payout_reminders" (
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "earned_notified_at" timestamp with time zone;--> statement-breakpoint
-- Commissions from before these emails existed count as already told, so
-- turning the feature on doesn't email promoters about old sales.
UPDATE "commissions" SET "earned_notified_at" = "created_at";--> statement-breakpoint
ALTER TABLE "payout_reminders" ADD CONSTRAINT "payout_reminders_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payout_reminders_key" ON "payout_reminders" USING btree ("workspace_id","livemode");--> statement-breakpoint
CREATE INDEX "commissions_unnotified_idx" ON "commissions" USING btree ("created_at") WHERE "commissions"."earned_notified_at" is null;