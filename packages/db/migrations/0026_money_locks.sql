CREATE TABLE "money_locks" (
	"workspace_id" text PRIMARY KEY NOT NULL
);
--> statement-breakpoint
ALTER TABLE "money_locks" ADD CONSTRAINT "money_locks_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;