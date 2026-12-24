CREATE TABLE "billing_starts" (
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"started_at" timestamp with time zone NOT NULL,
	"mrr" bigint NOT NULL
);
--> statement-breakpoint
CREATE TABLE "earlier_workspaces" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "billing_charges" ADD COLUMN "noticed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_charges" ADD COLUMN "charge_from" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "billing_starts" ADD CONSTRAINT "billing_starts_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "earlier_workspaces" ADD CONSTRAINT "earlier_workspaces_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "billing_starts_key" ON "billing_starts" USING btree ("workspace_id","livemode");--> statement-breakpoint
-- Workspaces from before MRR billing keep what they were told: no card at
-- the start, and nothing to pay for a month their affiliates bring in no
-- more than the limit (see earlier_workspaces).
INSERT INTO "earlier_workspaces" ("workspace_id", "created_at") SELECT "id", "created_at" FROM "organization" ON CONFLICT DO NOTHING;--> statement-breakpoint
-- A fee already owed whose owner was emailed about it stays as it was; one
-- nobody was told about waits for its email.
UPDATE "billing_charges" SET "noticed_at" = "created_at", "charge_from" = "created_at" WHERE "standalone" AND "settled_at" IS NULL AND ("stripe_invoice_id" IS NOT NULL OR EXISTS (SELECT 1 FROM "billing_notices" WHERE "billing_notices"."workspace_id" = "billing_charges"."workspace_id" AND "billing_notices"."livemode" = "billing_charges"."livemode" AND "billing_notices"."problem_since" = "billing_charges"."created_at"));
