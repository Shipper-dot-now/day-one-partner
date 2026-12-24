CREATE TABLE "billing_checkouts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid() NOT NULL,
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"ip_country" text,
	"billing_country" text NOT NULL,
	"refused" boolean NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "workspace_billing" ADD COLUMN "billing_country" text;--> statement-breakpoint
ALTER TABLE "workspace_billing" ADD COLUMN "country_refused_at" timestamp with time zone;--> statement-breakpoint
CREATE INDEX "billing_checkouts_workspace_idx" ON "billing_checkouts" USING btree ("workspace_id","created_at");