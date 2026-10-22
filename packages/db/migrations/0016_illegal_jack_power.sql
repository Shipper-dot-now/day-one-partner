CREATE TABLE "migration_import_keys" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"import_id" uuid NOT NULL,
	"key" text NOT NULL,
	"owner" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "migration_import_rows" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"import_id" uuid NOT NULL,
	"position" integer NOT NULL,
	"kind" text NOT NULL,
	"external_id" text NOT NULL,
	"data" jsonb NOT NULL
);
--> statement-breakpoint
CREATE TABLE "migration_imports" (
	"id" uuid PRIMARY KEY NOT NULL,
	"workspace_id" text NOT NULL,
	"requested_by_user_id" text NOT NULL,
	"approved_by_user_id" text,
	"configuration" jsonb NOT NULL,
	"uploads" jsonb NOT NULL,
	"status" text DEFAULT 'queued' NOT NULL,
	"phase" text DEFAULT 'preview' NOT NULL,
	"fingerprint" text NOT NULL,
	"total_records" integer NOT NULL,
	"processed_records" integer DEFAULT 0 NOT NULL,
	"committed_records" integer DEFAULT 0 NOT NULL,
	"summary" jsonb NOT NULL,
	"result" jsonb,
	"error" text,
	"attempt_id" uuid,
	"queue_job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "migration_upload_chunks" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"upload_id" uuid NOT NULL,
	"part" integer NOT NULL,
	"data" text NOT NULL,
	"checksum" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "migration_uploads" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"created_by_user_id" text NOT NULL,
	"kind" text NOT NULL,
	"source" text NOT NULL,
	"format" text NOT NULL,
	"filename" text NOT NULL,
	"status" text DEFAULT 'uploading' NOT NULL,
	"next_part" integer DEFAULT 0 NOT NULL,
	"bytes" bigint DEFAULT 0 NOT NULL,
	"records" integer DEFAULT 0 NOT NULL,
	"headers" text[] DEFAULT '{}' NOT NULL,
	"error" text,
	"attempt_id" uuid,
	"queue_job_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "migration_import_keys" ADD CONSTRAINT "migration_import_keys_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_import_keys" ADD CONSTRAINT "migration_import_keys_import_id_migration_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."migration_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_import_rows" ADD CONSTRAINT "migration_import_rows_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_import_rows" ADD CONSTRAINT "migration_import_rows_import_id_migration_imports_id_fk" FOREIGN KEY ("import_id") REFERENCES "public"."migration_imports"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_imports" ADD CONSTRAINT "migration_imports_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_imports" ADD CONSTRAINT "migration_imports_requested_by_user_id_user_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_imports" ADD CONSTRAINT "migration_imports_approved_by_user_id_user_id_fk" FOREIGN KEY ("approved_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_upload_chunks" ADD CONSTRAINT "migration_upload_chunks_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_upload_chunks" ADD CONSTRAINT "migration_upload_chunks_upload_id_migration_uploads_id_fk" FOREIGN KEY ("upload_id") REFERENCES "public"."migration_uploads"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_uploads" ADD CONSTRAINT "migration_uploads_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "migration_uploads" ADD CONSTRAINT "migration_uploads_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "migration_import_keys_owner" ON "migration_import_keys" USING btree ("import_id","key");--> statement-breakpoint
CREATE UNIQUE INDEX "migration_import_rows_position" ON "migration_import_rows" USING btree ("import_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "migration_import_rows_source" ON "migration_import_rows" USING btree ("import_id","kind","external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "migration_upload_chunks_part" ON "migration_upload_chunks" USING btree ("upload_id","part");