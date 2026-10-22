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
	"activated_by_user_id" text,
	"reviewed_by_user_id" text,
	"revision" integer DEFAULT 0 NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "migration_records" ADD COLUMN "source_campaign" text;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "imported_history_known" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_affiliate_id_affiliates_id_fk" FOREIGN KEY ("affiliate_id") REFERENCES "public"."affiliates"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_referral_id_referrals_id_fk" FOREIGN KEY ("referral_id") REFERENCES "public"."referrals"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_activated_by_user_id_user_id_fk" FOREIGN KEY ("activated_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD CONSTRAINT "imported_customers_reviewed_by_user_id_user_id_fk" FOREIGN KEY ("reviewed_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "imported_customers_source_key" ON "imported_customers" USING btree ("workspace_id","source","source_account","external_id");--> statement-breakpoint
CREATE INDEX "imported_customers_workspace_idx" ON "imported_customers" USING btree ("workspace_id","id");