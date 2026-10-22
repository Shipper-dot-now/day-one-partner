-- Databases that already applied the migration branch skipped main's earlier
-- promotion-code migration by timestamp. Fresh and main databases already have it.
DO $$
BEGIN
  IF to_regclass('public.promotion_code_assignments') IS NULL THEN
CREATE TABLE "promotion_code_assignments" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"program_id" uuid NOT NULL,
	"affiliate_id" uuid NOT NULL,
	"stripe_account_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"stripe_promotion_code_id" text NOT NULL,
	"code" text NOT NULL,
	"assigned_at" timestamp with time zone DEFAULT now() NOT NULL,
	"disabled_at" timestamp with time zone,
	CONSTRAINT "promotion_code_assignments_dates_check" CHECK ("promotion_code_assignments"."disabled_at" is null or "promotion_code_assignments"."disabled_at" >= "promotion_code_assignments"."assigned_at")
);

ALTER TABLE "referrals" ADD COLUMN "promotion_code_assignment_id" uuid;
ALTER TABLE "promotion_code_assignments" ADD CONSTRAINT "promotion_code_assignments_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "promotion_code_assignments" ADD CONSTRAINT "promotion_code_assignments_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE cascade ON UPDATE no action;
ALTER TABLE "promotion_code_assignments" ADD CONSTRAINT "promotion_code_assignments_affiliate_id_affiliates_id_fk" FOREIGN KEY ("affiliate_id") REFERENCES "public"."affiliates"("id") ON DELETE cascade ON UPDATE no action;
CREATE UNIQUE INDEX "promotion_code_assignments_owner_key" ON "promotion_code_assignments" USING btree ("workspace_id","stripe_account_id","livemode","stripe_promotion_code_id");
CREATE INDEX "promotion_code_assignments_affiliate_idx" ON "promotion_code_assignments" USING btree ("workspace_id","affiliate_id");
ALTER TABLE "referrals" ADD CONSTRAINT "referrals_promotion_code_assignment_id_promotion_code_assignments_id_fk" FOREIGN KEY ("promotion_code_assignment_id") REFERENCES "public"."promotion_code_assignments"("id") ON DELETE no action ON UPDATE no action;
  END IF;
END $$;
