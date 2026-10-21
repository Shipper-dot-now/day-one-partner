-- Earlier feature-branch databases have later migration timestamps but no promo table.
-- Keep their existing import records and apply the missing main-branch table.
DO $$
BEGIN
  IF to_regclass('public.program_posts') IS NULL THEN
    CREATE TABLE "program_posts" (
      "id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
      "workspace_id" text NOT NULL,
      "program_id" uuid NOT NULL,
      "title" text NOT NULL,
      "body" text NOT NULL,
      "created_at" timestamp with time zone DEFAULT now() NOT NULL,
      "updated_at" timestamp with time zone DEFAULT now() NOT NULL,
      CONSTRAINT "program_posts_length_check" CHECK (char_length("program_posts"."title") between 1 and 100 and char_length("program_posts"."body") between 1 and 2000)
    );

    ALTER TABLE "program_posts" ADD CONSTRAINT "program_posts_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;
    ALTER TABLE "program_posts" ADD CONSTRAINT "program_posts_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE cascade ON UPDATE no action;
    CREATE INDEX "program_posts_program_idx" ON "program_posts" USING btree ("program_id","created_at");
  END IF;
END $$;
