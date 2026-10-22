-- Preserve previously imported branch data when updating to the merged history.
DO $$
BEGIN
  IF to_regclass('public.migration_records') IS NULL THEN
CREATE TABLE "migration_records" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"source" text NOT NULL,
	"source_account" text NOT NULL,
	"livemode" boolean NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"target_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"created_by_user_id" text,
	"note" text,
	"legacy_links" text[] DEFAULT '{}' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

CREATE TABLE "migration_runs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"requested_by_user_id" text NOT NULL,
	"fingerprint" text NOT NULL,
	"source" text NOT NULL,
	"source_account" text NOT NULL,
	"program_id" uuid NOT NULL,
	"summary" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);

ALTER TABLE "referrals" ADD COLUMN "imported_cutover_at" timestamp with time zone;
ALTER TABLE "referrals" ADD COLUMN "imported_first_paid_at" timestamp with time zone;
ALTER TABLE "referrals" ADD COLUMN "imported_commissioned" integer DEFAULT 0 NOT NULL;
ALTER TABLE "migration_records" ADD CONSTRAINT "migration_records_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "migration_records" ADD CONSTRAINT "migration_records_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "migration_runs" ADD CONSTRAINT "migration_runs_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;
ALTER TABLE "migration_runs" ADD CONSTRAINT "migration_runs_requested_by_user_id_user_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
CREATE UNIQUE INDEX "migration_records_source_key" ON "migration_records" USING btree ("workspace_id","source","source_account","kind","external_id");
CREATE UNIQUE INDEX "migration_runs_fingerprint_key" ON "migration_runs" USING btree ("workspace_id","fingerprint");
  END IF;
END $$;
