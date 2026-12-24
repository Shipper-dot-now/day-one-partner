CREATE TABLE "program_file_contents" (
	"file_id" uuid PRIMARY KEY NOT NULL,
	"base64" text NOT NULL
);
--> statement-breakpoint
CREATE TABLE "program_files" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"program_id" uuid NOT NULL,
	"name" text NOT NULL,
	"file_name" text NOT NULL,
	"type" text NOT NULL,
	"size" integer NOT NULL,
	"width" integer,
	"height" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "program_files_shape_check" CHECK (char_length("program_files"."name") between 1 and 100 and char_length("program_files"."file_name") between 1 and 120 and "program_files"."size" between 1 and 5000000)
);
--> statement-breakpoint
ALTER TABLE "program_file_contents" ADD CONSTRAINT "program_file_contents_file_id_program_files_id_fk" FOREIGN KEY ("file_id") REFERENCES "public"."program_files"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_files" ADD CONSTRAINT "program_files_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "program_files" ADD CONSTRAINT "program_files_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "program_files_program_idx" ON "program_files" USING btree ("program_id","created_at");--> statement-breakpoint
CREATE INDEX "program_files_workspace_idx" ON "program_files" USING btree ("workspace_id");