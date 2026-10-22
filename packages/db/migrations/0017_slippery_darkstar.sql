CREATE TABLE "migration_upload_rows" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"upload_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
ALTER TABLE "migration_uploads" ADD COLUMN "size" bigint NOT NULL;--> statement-breakpoint
ALTER TABLE "migration_upload_rows" ADD CONSTRAINT "migration_upload_rows_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_upload_rows" ADD CONSTRAINT "migration_upload_rows_upload_id_migration_uploads_id_fk" FOREIGN KEY ("upload_id") REFERENCES "public"."migration_uploads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "migration_upload_rows_position" ON "migration_upload_rows" USING btree ("upload_id","position");