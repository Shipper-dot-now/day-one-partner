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
--> statement-breakpoint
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
--> statement-breakpoint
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
--> statement-breakpoint
ALTER TABLE "billing_charges" ADD CONSTRAINT "billing_charges_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "billing_usage" ADD CONSTRAINT "billing_usage_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_billing" ADD CONSTRAINT "workspace_billing_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_charges_key" ON "billing_charges" USING btree ("workspace_id","livemode","month");--> statement-breakpoint
CREATE UNIQUE INDEX "billing_usage_key" ON "billing_usage" USING btree ("workspace_id","livemode","month");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_billing_key" ON "workspace_billing" USING btree ("workspace_id","livemode");--> statement-breakpoint
CREATE UNIQUE INDEX "workspace_billing_customer_key" ON "workspace_billing" USING btree ("stripe_customer_id");