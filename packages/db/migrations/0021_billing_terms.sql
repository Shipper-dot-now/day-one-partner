CREATE TABLE "billing_terms" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"livemode" boolean NOT NULL,
	"starts_month" text NOT NULL,
	"model" text NOT NULL,
	"free_up_to" bigint NOT NULL,
	"rate_basis_points" integer,
	"basis" text NOT NULL,
	"price_id" text NOT NULL,
	"created_by" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "billing_terms_month_check" CHECK ("billing_terms"."starts_month" ~ '^\d{4}-\d{2}$'),
	CONSTRAINT "billing_terms_free_check" CHECK ("billing_terms"."free_up_to" >= 0),
	CONSTRAINT "billing_terms_rate_check" CHECK (("billing_terms"."model" = 'flat' and "billing_terms"."rate_basis_points" is null) or ("billing_terms"."model" = 'percentage' and "billing_terms"."rate_basis_points" between 1 and 10000))
);
--> statement-breakpoint
ALTER TABLE "workspace_billing" ADD COLUMN "stripe_price_id" text;--> statement-breakpoint
ALTER TABLE "billing_terms" ADD CONSTRAINT "billing_terms_created_by_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "billing_terms_mode_idx" ON "billing_terms" USING btree ("livemode","starts_month");