CREATE TABLE "customer_migration_payments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"customer_id" uuid NOT NULL,
	"external_id" text NOT NULL,
	"paid_at" timestamp with time zone NOT NULL,
	"payment" jsonb NOT NULL,
	"processed_at" timestamp with time zone
);
--> statement-breakpoint
CREATE TABLE "imported_customers" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"source" text NOT NULL,
	"source_account" text NOT NULL,
	"external_id" text NOT NULL,
	"program_id" uuid NOT NULL,
	"livemode" boolean NOT NULL,
	"cutover_at" timestamp with time zone NOT NULL,
	"profile" jsonb NOT NULL,
	"fingerprint" text NOT NULL,
	"affiliate_id" uuid,
	"attribution_issue" text,
	"stripe_customer_id" text,
	"stripe_account_id" text,
	"billing_evidence" text,
	"history_known" boolean DEFAULT false NOT NULL,
	"commissioned_payments" integer,
	"first_paid_at" timestamp with time zone,
	"history_evidence" text,
	"terms_confirmed" boolean DEFAULT false NOT NULL,
	"referral_id" uuid,
	"activation_status" text DEFAULT 'inactive' NOT NULL,
	"activation_error" text,
	"catchup_phase" text DEFAULT 'invoices' NOT NULL,
	"catchup_cursor" text,
	"catchup_step" integer DEFAULT 0 NOT NULL,
	"catchup_watermark" timestamp with time zone,
	"activated_by_user_id" text,
	"reviewed_by_user_id" text,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "migration_connector_records" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"connector_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"program_key" text NOT NULL,
	"data" jsonb NOT NULL,
	"source_fingerprint" text DEFAULT '' NOT NULL,
	"confirmed_attribution" text,
	"destination_fingerprint" text,
	"destination_id" uuid,
	"seen" boolean DEFAULT true NOT NULL,
	"processed" boolean DEFAULT false NOT NULL,
	"issues" text[] DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE "migration_connectors" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"requested_by_user_id" text NOT NULL,
	"approved_by_user_id" text,
	"source" text NOT NULL,
	"source_account" text,
	"encrypted_credentials" text,
	"stripe_connection_id" uuid NOT NULL,
	"stripe_account_id" text,
	"livemode" boolean NOT NULL,
	"status" text DEFAULT 'discovering' NOT NULL,
	"phase" text DEFAULT 'discover' NOT NULL,
	"tasks" jsonb DEFAULT '[]'::jsonb NOT NULL,
	"step" integer DEFAULT 0 NOT NULL,
	"cursor" text,
	"queue_job_id" uuid,
	"fingerprint" text,
	"approved_fingerprint" text,
	"cutover_at" timestamp with time zone,
	"source_stopped_at" timestamp with time zone,
	"source_stopped_by_user_id" text,
	"error" text,
	"dismissed_at" timestamp with time zone,
	"notified_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD COLUMN "opening_balance_held" boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE "migration_records" ADD COLUMN "source_campaign" text;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "imported_activation_ready" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "imported_history_known" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_migration_payments" ADD CONSTRAINT "customer_migration_payments_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_migration_payments" ADD CONSTRAINT "customer_migration_payments_customer_id_imported_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."imported_customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_affiliate_id_affiliates_id_fk" FOREIGN KEY ("affiliate_id") REFERENCES "public"."affiliates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_activated_by_user_id_user_id_fk" FOREIGN KEY ("activated_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_reviewed_by_user_id_user_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_connector_records" ADD CONSTRAINT "migration_connector_records_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_connector_records" ADD CONSTRAINT "migration_connector_records_connector_id_migration_connectors_id_fk" FOREIGN KEY ("connector_id") REFERENCES "public"."migration_connectors"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_connectors" ADD CONSTRAINT "migration_connectors_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_connectors" ADD CONSTRAINT "migration_connectors_requested_by_user_id_user_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_connectors" ADD CONSTRAINT "migration_connectors_approved_by_user_id_user_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_connectors" ADD CONSTRAINT "migration_connectors_source_stopped_by_user_id_user_id_fk" FOREIGN KEY ("source_stopped_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_migration_payments_source_key" ON "customer_migration_payments" USING btree ("customer_id","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "imported_customers_source_key" ON "imported_customers" USING btree ("workspace_id","source","source_account","external_id");--> statement-breakpoint
CREATE INDEX "imported_customers_workspace_idx" ON "imported_customers" USING btree ("workspace_id","id");--> statement-breakpoint
CREATE UNIQUE INDEX "migration_connector_records_key" ON "migration_connector_records" USING btree ("connector_id","kind","external_id","program_key");--> statement-breakpoint
CREATE INDEX "migration_connector_records_batch" ON "migration_connector_records" USING btree ("connector_id","kind","id");--> statement-breakpoint
CREATE INDEX "migration_connectors_workspace" ON "migration_connectors" USING btree ("workspace_id","created_at");--> statement-breakpoint
ALTER TABLE "ledger_entries" ADD CONSTRAINT "ledger_entries_opening_hold_check" CHECK (not "ledger_entries"."opening_balance_held" or ("ledger_entries"."kind" = 'opening_balance' and "ledger_entries"."commission_id" is null));