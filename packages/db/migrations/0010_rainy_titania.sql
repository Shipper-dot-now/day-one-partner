ALTER TABLE "migration_records" ADD COLUMN "created_by_user_id" text;--> statement-breakpoint
ALTER TABLE "migration_records" ADD COLUMN "note" text;--> statement-breakpoint
ALTER TABLE "migration_records" ADD CONSTRAINT "migration_records_created_by_user_id_user_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;