CREATE TABLE "site_sign_in_codes" (
	"workspace_id" text NOT NULL,
	"email" text NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "site_sign_in_codes_workspace_id_email_pk" PRIMARY KEY("workspace_id","email")
);
--> statement-breakpoint
CREATE TABLE "workspace_brands" (
	"workspace_id" text PRIMARY KEY NOT NULL,
	"color" text,
	"logo_type" text,
	"logo_base64" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "workspace_brands_logo_whole" CHECK (("workspace_brands"."logo_type" is null) = ("workspace_brands"."logo_base64" is null)),
	CONSTRAINT "workspace_brands_color_hex" CHECK ("workspace_brands"."color" is null or "workspace_brands"."color" ~ '^#[0-9a-f]{6}$')
);
--> statement-breakpoint
ALTER TABLE "site_sign_in_codes" ADD CONSTRAINT "site_sign_in_codes_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "workspace_brands" ADD CONSTRAINT "workspace_brands_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;