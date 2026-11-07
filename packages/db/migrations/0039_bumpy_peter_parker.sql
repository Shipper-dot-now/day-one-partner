CREATE TABLE "affiliate_commission_rules" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"affiliate_id" uuid NOT NULL,
	"commission_type" text NOT NULL,
	"commission_basis_points" integer,
	"commission_amount" bigint,
	"commission_currency" text,
	"commission_duration" text DEFAULT 'once' NOT NULL,
	"commission_months" integer,
	"commission_initial_basis_points" integer,
	"commission_initial_payments" integer,
	"updated_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "affiliate_commission_rules_commission_reward_check" CHECK (("affiliate_commission_rules"."commission_type" = 'percentage'
            and "affiliate_commission_rules"."commission_basis_points" between 1 and 10000
            and "affiliate_commission_rules"."commission_amount" is null
            and "affiliate_commission_rules"."commission_currency" is null)
        or ("affiliate_commission_rules"."commission_type" = 'flat'
            and "affiliate_commission_rules"."commission_amount" > 0
            and "affiliate_commission_rules"."commission_currency" ~ '^[A-Z]{3}$'
            and "affiliate_commission_rules"."commission_basis_points" is null)),
	CONSTRAINT "affiliate_commission_rules_commission_duration_check" CHECK (("affiliate_commission_rules"."commission_duration" = 'months') = ("affiliate_commission_rules"."commission_months" is not null)
        and coalesce("affiliate_commission_rules"."commission_months" between 1 and 120, true)),
	CONSTRAINT "affiliate_commission_rules_commission_initial_check" CHECK (("affiliate_commission_rules"."commission_initial_basis_points" is null and "affiliate_commission_rules"."commission_initial_payments" is null)
        or ("affiliate_commission_rules"."commission_type" = 'percentage'
          and "affiliate_commission_rules"."commission_duration" <> 'once'
          and "affiliate_commission_rules"."commission_initial_basis_points" is not null
          and "affiliate_commission_rules"."commission_initial_payments" is not null
          and "affiliate_commission_rules"."commission_initial_basis_points" between 1 and 10000
          and "affiliate_commission_rules"."commission_initial_payments" between 1 and 10000))
);
--> statement-breakpoint
CREATE TABLE "commission_adjustments" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"commission_id" uuid NOT NULL,
	"ledger_entry_id" uuid NOT NULL,
	"amount" bigint NOT NULL,
	"currency" text NOT NULL,
	"reason" text NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "commission_adjustments_amount_check" CHECK ("commission_adjustments"."amount" <> 0 and "commission_adjustments"."currency" ~ '^[A-Z]{3}$'),
	CONSTRAINT "commission_adjustments_reason_check" CHECK (char_length("commission_adjustments"."reason") between 1 and 500)
);
--> statement-breakpoint
CREATE TABLE "webhook_deliveries" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"endpoint_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"livemode" boolean NOT NULL,
	"payload" jsonb NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"last_status_code" integer,
	"last_error" text,
	"next_attempt_at" timestamp with time zone,
	"delivered_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "webhook_deliveries_delivered_check" CHECK (("webhook_deliveries"."status" = 'delivered') = ("webhook_deliveries"."delivered_at" is not null))
);
--> statement-breakpoint
CREATE TABLE "webhook_endpoints" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"url" text NOT NULL,
	"description" text,
	"event_types" text[] DEFAULT '{}'::text[] NOT NULL,
	"secret_ciphertext" text NOT NULL,
	"enabled" boolean DEFAULT true NOT NULL,
	"created_by_user_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "commission_tiers" jsonb;--> statement-breakpoint
ALTER TABLE "migration_connectors" ADD COLUMN "balances_revision" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "credited_by_user_id" text;--> statement-breakpoint
ALTER TABLE "affiliate_commission_rules" ADD CONSTRAINT "affiliate_commission_rules_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affiliate_commission_rules" ADD CONSTRAINT "affiliate_commission_rules_affiliate_id_affiliates_id_fk" FOREIGN KEY ("affiliate_id") REFERENCES "public"."affiliates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affiliate_commission_rules" ADD CONSTRAINT "affiliate_commission_rules_updated_by_user_id_user_id_fk" FOREIGN KEY ("updated_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_adjustments" ADD CONSTRAINT "commission_adjustments_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_adjustments" ADD CONSTRAINT "commission_adjustments_commission_id_commissions_id_fk" FOREIGN KEY ("commission_id") REFERENCES "public"."commissions"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_adjustments" ADD CONSTRAINT "commission_adjustments_ledger_entry_id_ledger_entries_id_fk" FOREIGN KEY ("ledger_entry_id") REFERENCES "public"."ledger_entries"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "commission_adjustments" ADD CONSTRAINT "commission_adjustments_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_deliveries" ADD CONSTRAINT "webhook_deliveries_endpoint_id_webhook_endpoints_id_fk" FOREIGN KEY ("endpoint_id") REFERENCES "public"."webhook_endpoints"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "webhook_endpoints" ADD CONSTRAINT "webhook_endpoints_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "affiliate_commission_rules_affiliate_key" ON "affiliate_commission_rules" USING btree ("affiliate_id");--> statement-breakpoint
CREATE INDEX "affiliate_commission_rules_workspace_idx" ON "affiliate_commission_rules" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "commission_adjustments_ledger_entry_key" ON "commission_adjustments" USING btree ("ledger_entry_id");--> statement-breakpoint
CREATE INDEX "commission_adjustments_commission_idx" ON "commission_adjustments" USING btree ("commission_id");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_endpoint_idx" ON "webhook_deliveries" USING btree ("endpoint_id","created_at");--> statement-breakpoint
CREATE INDEX "webhook_deliveries_workspace_idx" ON "webhook_deliveries" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "webhook_endpoints_workspace_idx" ON "webhook_endpoints" USING btree ("workspace_id");--> statement-breakpoint
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_credited_by_user_id_user_id_fk" FOREIGN KEY ("credited_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_commission_tiers_check" CHECK ("programs"."commission_tiers" is null
        or ("programs"."commission_type" = 'percentage'
          and jsonb_typeof("programs"."commission_tiers") = 'array'
          and jsonb_array_length("programs"."commission_tiers") between 1 and 10));--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_adjustment_check" CHECK ("ledger_entries"."kind" <> 'adjustment' or ("ledger_entries"."commission_id" is not null and "ledger_entries"."amount" <> 0));