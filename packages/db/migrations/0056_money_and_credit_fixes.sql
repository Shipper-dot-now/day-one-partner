CREATE TABLE "commission_exclusions" (
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"referral_id" uuid NOT NULL,
	"affiliate_id" uuid NOT NULL,
	"payment_key" text NOT NULL,
	"reason" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commission_exclusions_key" PRIMARY KEY("referral_id","affiliate_id","payment_key")
);
--> statement-breakpoint
DROP INDEX "commissions_invoice_key";--> statement-breakpoint
DROP INDEX "commissions_payment_intent_key";--> statement-breakpoint
DROP INDEX "commissions_provider_payment_key";--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "reassigned_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "provider_events" ADD COLUMN "unmatched_email_hash" text;--> statement-breakpoint
ALTER TABLE "provider_events" ADD COLUMN "resume_attempted_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "clicks" ADD COLUMN "visited_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "commission_exclusions" ADD CONSTRAINT "commission_exclusions_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_exclusions" ADD CONSTRAINT "commission_exclusions_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_exclusions" ADD CONSTRAINT "commission_exclusions_affiliate_id_affiliates_id_fk" FOREIGN KEY ("affiliate_id") REFERENCES "public"."affiliates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "provider_events_unmatched_email_idx" ON "provider_events" USING btree ("workspace_id","livemode","unmatched_email_hash","received_at") WHERE "provider_events"."unmatched_email_hash" is not null;--> statement-breakpoint
CREATE INDEX "provider_events_resume_idx" ON "provider_events" USING btree ("provider_account_id","received_at") WHERE "provider_events"."resume_attempted_at" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "commissions_invoice_key" ON "commissions" USING btree ("workspace_id","livemode","stripe_invoice_id") WHERE "commissions"."stripe_invoice_id" is not null and "commissions"."reassigned_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "commissions_payment_intent_key" ON "commissions" USING btree ("workspace_id","livemode","stripe_payment_intent_id") WHERE "commissions"."stripe_invoice_id" is null and "commissions"."reassigned_at" is null;--> statement-breakpoint
CREATE UNIQUE INDEX "commissions_provider_payment_key" ON "commissions" USING btree ("workspace_id","livemode","provider","provider_payment_id") WHERE "commissions"."provider_payment_id" is not null and "commissions"."reassigned_at" is null;