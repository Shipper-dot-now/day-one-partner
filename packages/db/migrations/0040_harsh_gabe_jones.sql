CREATE TABLE "payout_accounts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"provider" text NOT NULL,
	"livemode" boolean NOT NULL,
	"account_id" text NOT NULL,
	"account_name" text,
	"status" text DEFAULT 'active' NOT NULL,
	"revocation_reason" text,
	"credentials_ciphertext" text,
	"connected_by_user_id" text,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payout_accounts_credentials_check" CHECK (("payout_accounts"."status" = 'active') = ("payout_accounts"."credentials_ciphertext" is not null and "payout_accounts"."revocation_reason" is null))
);
--> statement-breakpoint
CREATE TABLE "payout_schedules" (
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"day_of_month" integer NOT NULL,
	"last_run_month" text,
	"updated_by_user_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payout_schedules_day_check" CHECK ("payout_schedules"."day_of_month" between 1 and 28)
);
--> statement-breakpoint
CREATE TABLE "provider_connections" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"provider" text NOT NULL,
	"account_id" text NOT NULL,
	"account_name" text,
	"livemode" boolean NOT NULL,
	"status" text DEFAULT 'active' NOT NULL,
	"revocation_reason" text,
	"api_key_ciphertext" text,
	"webhook_id" text,
	"webhook_secret_ciphertext" text,
	"synced_through" timestamp with time zone,
	"synced_at" timestamp with time zone,
	"connected_by_user_id" text,
	"connected_at" timestamp with time zone DEFAULT now() NOT NULL,
	"revoked_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "provider_connections_credentials_check" CHECK (("provider_connections"."status" = 'revoked'
            and "provider_connections"."revocation_reason" is not null
            and "provider_connections"."api_key_ciphertext" is null
            and "provider_connections"."webhook_secret_ciphertext" is null)
        or ("provider_connections"."status" = 'active'
            and "provider_connections"."revocation_reason" is null
            and "provider_connections"."api_key_ciphertext" is not null
            and "provider_connections"."webhook_id" is not null
            and "provider_connections"."webhook_secret_ciphertext" is not null))
);
--> statement-breakpoint
ALTER TABLE "commissions" DROP CONSTRAINT "commissions_payment_check";--> statement-breakpoint
ALTER TABLE "referrals" DROP CONSTRAINT "referrals_subject_check";--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "provider" text DEFAULT 'stripe' NOT NULL;--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "provider_payment_id" text;--> statement-breakpoint
ALTER TABLE "commissions" ADD COLUMN "provider_customer_id" text;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "sent_via" text;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "send_requested_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "sent_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "provider_batch_id" text;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "provider_item_id" text;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "provider_status" text;--> statement-breakpoint
ALTER TABLE "payouts" ADD COLUMN "provider_error" text;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "provider" text DEFAULT 'stripe' NOT NULL;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "provider_customer_id" text;--> statement-breakpoint
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_accounts" ADD CONSTRAINT "payout_accounts_connected_by_user_id_user_id_fk" FOREIGN KEY ("connected_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_schedules" ADD CONSTRAINT "payout_schedules_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_schedules" ADD CONSTRAINT "payout_schedules_updated_by_user_id_user_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD CONSTRAINT "provider_connections_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "provider_connections" ADD CONSTRAINT "provider_connections_connected_by_user_id_user_id_fk" FOREIGN KEY ("connected_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "payout_accounts_workspace_key" ON "payout_accounts" USING btree ("workspace_id","provider","livemode");--> statement-breakpoint
CREATE UNIQUE INDEX "payout_schedules_key" ON "payout_schedules" USING btree ("workspace_id","livemode");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_connections_workspace_key" ON "provider_connections" USING btree ("workspace_id","provider","livemode");--> statement-breakpoint
CREATE UNIQUE INDEX "provider_connections_account_key" ON "provider_connections" USING btree ("provider","account_id","livemode") WHERE "provider_connections"."status" = 'active';--> statement-breakpoint
CREATE INDEX "provider_connections_active_idx" ON "provider_connections" USING btree ("synced_at") WHERE "provider_connections"."status" = 'active';--> statement-breakpoint
CREATE UNIQUE INDEX "commissions_provider_payment_key" ON "commissions" USING btree ("workspace_id","livemode","provider","provider_payment_id") WHERE "commissions"."provider_payment_id" is not null;--> statement-breakpoint
CREATE INDEX "provider_events_provider_customer_idx" ON "provider_events" USING btree ("workspace_id","type",("payload" -> 'data' ->> 'customer_id')) WHERE "provider_events"."workspace_id" is not null and "provider_events"."provider" in ('paddle', 'polar');--> statement-breakpoint
CREATE INDEX "provider_events_provider_payment_idx" ON "provider_events" USING btree ("workspace_id",(coalesce("payload" -> 'data' ->> 'transaction_id', "payload" -> 'data' ->> 'order_id'))) WHERE "provider_events"."workspace_id" is not null and "provider_events"."provider" in ('paddle', 'polar');--> statement-breakpoint
CREATE INDEX "payouts_sending_idx" ON "payouts" USING btree ("sent_at") WHERE "payouts"."sent_via" is not null;--> statement-breakpoint
CREATE UNIQUE INDEX "referrals_provider_customer_key" ON "referrals" USING btree ("workspace_id","livemode","provider","provider_customer_id") WHERE "referrals"."provider_customer_id" is not null;--> statement-breakpoint
ALTER TABLE "commissions" ADD CONSTRAINT "commissions_payment_check" CHECK (("commissions"."provider" = 'stripe'
            and "commissions"."provider_payment_id" is null
            and ("commissions"."stripe_invoice_id" is not null or "commissions"."stripe_payment_intent_id" is not null))
        or ("commissions"."provider" <> 'stripe'
            and "commissions"."provider_payment_id" is not null
            and "commissions"."stripe_invoice_id" is null
            and "commissions"."stripe_payment_intent_id" is null
            and "commissions"."stripe_customer_id" is null));--> statement-breakpoint
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_sending_check" CHECK (("payouts"."sent_via" is null) = ("payouts"."send_requested_at" is null) and ("payouts"."sent_at" is null or "payouts"."sent_via" is not null));--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_subject_check" CHECK (("referrals"."provider" = 'stripe'
            and "referrals"."provider_customer_id" is null
            and ("referrals"."stripe_customer_id" is not null or "referrals"."stripe_payment_intent_id" is not null))
        or ("referrals"."provider" <> 'stripe'
            and "referrals"."provider_customer_id" is not null
            and "referrals"."stripe_customer_id" is null
            and "referrals"."stripe_payment_intent_id" is null));