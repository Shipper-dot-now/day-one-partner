-- Older migration-branch databases skipped these main migrations by timestamp.
-- Apply missing tables without removing imported accounts, attribution or money.
DO $$
BEGIN
  IF to_regclass('public.program_posts') IS NULL THEN
CREATE TABLE "program_posts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"program_id" uuid NOT NULL,
	"title" text NOT NULL,
	"body" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "program_posts_length_check" CHECK (char_length("program_posts"."title") between 1 and 100 and char_length("program_posts"."body") between 1 and 2000)
);

ALTER TABLE "program_posts" ADD CONSTRAINT "program_posts_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "program_posts" ADD CONSTRAINT "program_posts_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE cascade ON UPDATE no action;
CREATE INDEX "program_posts_program_idx" ON "program_posts" USING btree ("program_id","created_at");
  END IF;
  IF to_regclass('public.payouts') IS NULL THEN
CREATE TABLE "payout_batches" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "payout_profiles" (
	"user_id" text PRIMARY KEY NOT NULL,
	"method" text NOT NULL,
	"email" text NOT NULL,
	"account_name" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payout_profiles_length_check" CHECK (char_length("payout_profiles"."email") between 3 and 254 and char_length("payout_profiles"."account_name") between 1 and 100)
);

CREATE TABLE "payouts" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"batch_id" uuid NOT NULL,
	"affiliate_id" uuid NOT NULL,
	"livemode" boolean NOT NULL,
	"amount" bigint NOT NULL,
	"currency" text NOT NULL,
	"method" text NOT NULL,
	"recipient_email" text NOT NULL,
	"recipient_name" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"paid_at" timestamp with time zone,
	"paid_by_user_id" text,
	"cancelled_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payouts_amount_check" CHECK ("payouts"."amount" > 0),
	CONSTRAINT "payouts_status_check" CHECK (("payouts"."status" = 'paid') = ("payouts"."paid_at" is not null) and ("payouts"."status" = 'cancelled') = ("payouts"."cancelled_at" is not null))
);

ALTER TABLE "ledger_entries" ADD COLUMN "livemode" boolean;
-- Every existing entry belongs to a commission, which knows its mode. The
-- append-only trigger refuses updates, so it is paused for this one backfill
-- only; the migration runs in a transaction, so nothing else sees the gap.
ALTER TABLE "ledger_entries" DISABLE TRIGGER "ledger_entries_append_only";
UPDATE "ledger_entries" SET "livemode" = "commissions"."livemode" FROM "commissions" WHERE "commissions"."id" = "ledger_entries"."commission_id";
UPDATE "ledger_entries" SET "livemode" = "migration_records"."livemode" FROM "migration_records" WHERE "ledger_entries"."commission_id" IS NULL AND "migration_records"."target_id" = "ledger_entries"."id"::text AND "migration_records"."kind" IN ('balance', 'balance_reversal');
ALTER TABLE "ledger_entries" ENABLE TRIGGER "ledger_entries_append_only";
ALTER TABLE "ledger_entries" ALTER COLUMN "livemode" SET NOT NULL;
ALTER TABLE "ledger_entries" ADD COLUMN "payout_id" uuid;
ALTER TABLE "payout_batches" ADD CONSTRAINT "payout_batches_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "payout_batches" ADD CONSTRAINT "payout_batches_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
ALTER TABLE "payout_profiles" ADD CONSTRAINT "payout_profiles_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_batch_id_payout_batches_id_fk" FOREIGN KEY ("batch_id") REFERENCES "public"."payout_batches"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_affiliate_id_affiliates_id_fk" FOREIGN KEY ("affiliate_id") REFERENCES "public"."affiliates"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "payouts" ADD CONSTRAINT "payouts_paid_by_user_id_user_id_fk" FOREIGN KEY ("paid_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;
CREATE INDEX "payout_batches_workspace_idx" ON "payout_batches" USING btree ("workspace_id","livemode","created_at");
CREATE UNIQUE INDEX "payouts_batch_affiliate_key" ON "payouts" USING btree ("batch_id","affiliate_id","currency");
CREATE UNIQUE INDEX "payouts_open_key" ON "payouts" USING btree ("affiliate_id","currency") WHERE "payouts"."status" = 'pending';
CREATE INDEX "payouts_workspace_idx" ON "payouts" USING btree ("workspace_id","status");
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_payout_id_payouts_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."payouts"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_payout_check" CHECK (("ledger_entries"."kind" = 'payout') = ("ledger_entries"."payout_id" is not null));
  END IF;
  IF to_regclass('public.payout_reminders') IS NULL THEN
CREATE TABLE "payout_reminders" (
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"sent_at" timestamp with time zone NOT NULL
);

ALTER TABLE "commissions" ADD COLUMN "earned_notified_at" timestamp with time zone;
-- Commissions from before these emails existed count as already told, so
-- turning the feature on doesn't email promoters about old sales.
UPDATE "commissions" SET "earned_notified_at" = "created_at";
ALTER TABLE "payout_reminders" ADD CONSTRAINT "payout_reminders_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
CREATE UNIQUE INDEX "payout_reminders_key" ON "payout_reminders" USING btree ("workspace_id","livemode");
CREATE INDEX "commissions_unnotified_idx" ON "commissions" USING btree ("created_at") WHERE "commissions"."earned_notified_at" is null;
  END IF;
  IF to_regclass('public.workspace_billing') IS NULL THEN
CREATE TABLE "billing_charges" (
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"month" text NOT NULL,
	"usage" bigint NOT NULL,
	"amount" bigint NOT NULL,
	"stripe_invoice_item_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_charges_amount_check" CHECK ("billing_charges"."amount" > 0)
);

CREATE TABLE "billing_usage" (
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"month" text NOT NULL,
	"basis" text NOT NULL,
	"amount" bigint NOT NULL,
	"other_currencies" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"computed_at" timestamp with time zone NOT NULL,
	CONSTRAINT "billing_usage_month_check" CHECK ("billing_usage"."month" ~ '^\d{4}-\d{2}$')
);

CREATE TABLE "workspace_billing" (
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"stripe_customer_id" text NOT NULL,
	"stripe_subscription_id" text,
	"subscription_status" text,
	"current_period_end" timestamp with time zone,
	"subscription_event_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "billing_usage" ADD CONSTRAINT "billing_usage_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "workspace_billing" ADD CONSTRAINT "workspace_billing_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;
CREATE UNIQUE INDEX "billing_charges_key" ON "billing_charges" USING btree ("workspace_id","livemode","month");
CREATE UNIQUE INDEX "billing_usage_key" ON "billing_usage" USING btree ("workspace_id","livemode","month");
CREATE UNIQUE INDEX "workspace_billing_key" ON "workspace_billing" USING btree ("workspace_id","livemode");
CREATE UNIQUE INDEX "workspace_billing_customer_key" ON "workspace_billing" USING btree ("stripe_customer_id");
  END IF;
END $$;
