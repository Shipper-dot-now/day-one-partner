CREATE TABLE "customer_cards" (
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"stripe_customer_id" text NOT NULL,
	"card_hash" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "customer_cards_workspace_id_livemode_stripe_customer_id_card_hash_pk" PRIMARY KEY("workspace_id","livemode","stripe_customer_id","card_hash")
);
--> statement-breakpoint
CREATE TABLE "payout_profile_changes" (
	"user_id" text PRIMARY KEY NOT NULL,
	"method" text NOT NULL,
	"email" text NOT NULL,
	"account_name" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "payout_profile_changes_length_check" CHECK (char_length("payout_profile_changes"."email") between 3 and 254 and char_length("payout_profile_changes"."account_name") between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "review_above_amount" bigint;--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "review_above_currency" text;--> statement-breakpoint
ALTER TABLE "customer_cards" ADD CONSTRAINT "customer_cards_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "payout_profile_changes" ADD CONSTRAINT "payout_profile_changes_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "customer_cards_card_idx" ON "customer_cards" USING btree ("workspace_id","livemode","card_hash");--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_review_above_check" CHECK (("programs"."review_above_amount" is null and "programs"."review_above_currency" is null)
        or ("programs"."review_above_amount" > 0 and "programs"."review_above_currency" ~ '^[A-Z]{3}$'));