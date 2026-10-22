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
ALTER TABLE "imported_customers" ADD COLUMN "catchup_phase" text DEFAULT 'invoices' NOT NULL;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD COLUMN "catchup_cursor" text;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD COLUMN "catchup_step" integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE "imported_customers" ADD COLUMN "catchup_watermark" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "referrals" ADD COLUMN "imported_activation_ready" boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE "customer_migration_payments" ADD CONSTRAINT "customer_migration_payments_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "customer_migration_payments" ADD CONSTRAINT "customer_migration_payments_customer_id_imported_customers_id_fk" FOREIGN KEY ("customer_id") REFERENCES "public"."imported_customers"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "customer_migration_payments_source_key" ON "customer_migration_payments" USING btree ("customer_id","external_id");