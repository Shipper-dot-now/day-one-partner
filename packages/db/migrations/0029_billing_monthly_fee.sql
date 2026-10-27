CREATE TABLE "billing_notices" (
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"problem_since" timestamp with time zone NOT NULL,
	"notice" text NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_terms" DROP CONSTRAINT "billing_terms_rate_check";--> statement-breakpoint
ALTER TABLE "billing_charges" ADD COLUMN "standalone" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "billing_charges" ADD COLUMN "stripe_invoice_id" text;--> statement-breakpoint
ALTER TABLE "billing_charges" ADD COLUMN "pay_url" text;--> statement-breakpoint
ALTER TABLE "billing_charges" ADD COLUMN "declined_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_charges" ADD COLUMN "settled_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_terms" ADD COLUMN "monthly_fee" bigint;--> statement-breakpoint
ALTER TABLE "workspace_billing" ADD COLUMN "problem_since" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "provider_events" ADD COLUMN "held_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_notices" ADD CONSTRAINT "billing_notices_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_notices_key" ON "billing_notices" USING btree ("workspace_id","livemode","problem_since","notice");--> statement-breakpoint
CREATE INDEX "provider_events_held_idx" ON "provider_events" USING btree ("provider_account_id","received_at") WHERE "provider_events"."held_at" is not null and "provider_events"."processed_at" is null;--> statement-breakpoint
ALTER TABLE "billing_terms" ADD CONSTRAINT "billing_terms_plan_check" CHECK (("billing_terms"."model" = 'flat' and "billing_terms"."rate_basis_points" is null and "billing_terms"."monthly_fee" is null) or ("billing_terms"."model" = 'percentage' and "billing_terms"."rate_basis_points" between 1 and 10000 and "billing_terms"."monthly_fee" is null) or ("billing_terms"."model" = 'monthly_fee' and "billing_terms"."monthly_fee" > 0 and "billing_terms"."rate_basis_points" is null));--> statement-breakpoint
-- Workspaces already not paying when this ships get their grace from today.
UPDATE "workspace_billing" SET "problem_since" = now() WHERE "stripe_subscription_id" IS NOT NULL AND "subscription_status" NOT IN ('active', 'trialing');