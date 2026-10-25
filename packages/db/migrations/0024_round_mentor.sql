ALTER TABLE "migration_connectors" ADD COLUMN "source_stopped_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "migration_connectors" ADD COLUMN "source_stopped_by_user_id" text;--> statement-breakpoint
ALTER TABLE "migration_connectors" ADD CONSTRAINT "migration_connectors_source_stopped_by_user_id_user_id_fk" FOREIGN KEY ("source_stopped_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;
--> statement-breakpoint
UPDATE "migration_connectors" SET "source_stopped_at" = "cutover_at", "source_stopped_by_user_id" = "approved_by_user_id" WHERE "cutover_at" IS NOT NULL;
