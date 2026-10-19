CREATE TABLE "affiliates" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"program_id" uuid NOT NULL,
	"user_id" text NOT NULL,
	"status" text DEFAULT 'pending' NOT NULL,
	"application_note" text,
	"applied_at" timestamp with time zone DEFAULT now() NOT NULL,
	"decided_at" timestamp with time zone,
	"decided_by_user_id" text,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "programs" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"name" text NOT NULL,
	"slug" text NOT NULL,
	"website_url" text NOT NULL,
	"approval" text DEFAULT 'manual' NOT NULL,
	"attribution" text DEFAULT 'last_click' NOT NULL,
	"cookie_days" integer DEFAULT 60 NOT NULL,
	"hold_days" integer DEFAULT 30 NOT NULL,
	"commission_type" text NOT NULL,
	"commission_basis_points" integer,
	"commission_amount" bigint,
	"commission_currency" text,
	"commission_duration" text DEFAULT 'once' NOT NULL,
	"commission_months" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "programs_commission_reward_check" CHECK (("programs"."commission_type" = 'percentage'
            and "programs"."commission_basis_points" between 1 and 10000
            and "programs"."commission_amount" is null
            and "programs"."commission_currency" is null)
        or ("programs"."commission_type" = 'flat'
            and "programs"."commission_amount" > 0
            and "programs"."commission_currency" ~ '^[A-Z]{3}$'
            and "programs"."commission_basis_points" is null)),
	CONSTRAINT "programs_commission_duration_check" CHECK (("programs"."commission_duration" = 'months') = ("programs"."commission_months" is not null)
        and coalesce("programs"."commission_months" between 1 and 120, true)),
	CONSTRAINT "programs_days_check" CHECK ("programs"."cookie_days" between 1 and 365 and "programs"."hold_days" between 0 and 365)
);
--> statement-breakpoint
CREATE TABLE "referral_codes" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"affiliate_id" uuid NOT NULL,
	"code" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
ALTER TABLE "affiliates" ADD CONSTRAINT "affiliates_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affiliates" ADD CONSTRAINT "affiliates_program_id_programs_id_fk" FOREIGN KEY ("program_id") REFERENCES "public"."programs"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affiliates" ADD CONSTRAINT "affiliates_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "affiliates" ADD CONSTRAINT "affiliates_decided_by_user_id_user_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."user"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_codes" ADD CONSTRAINT "referral_codes_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "referral_codes" ADD CONSTRAINT "referral_codes_affiliate_id_affiliates_id_fk" FOREIGN KEY ("affiliate_id") REFERENCES "public"."affiliates"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "affiliates_program_user_key" ON "affiliates" USING btree ("program_id","user_id");--> statement-breakpoint
CREATE INDEX "affiliates_workspace_idx" ON "affiliates" USING btree ("workspace_id");--> statement-breakpoint
CREATE INDEX "affiliates_user_idx" ON "affiliates" USING btree ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "programs_slug_key" ON "programs" USING btree ("slug");--> statement-breakpoint
CREATE INDEX "programs_workspace_idx" ON "programs" USING btree ("workspace_id");--> statement-breakpoint
CREATE UNIQUE INDEX "referral_codes_workspace_code_key" ON "referral_codes" USING btree ("workspace_id","code");--> statement-breakpoint
CREATE INDEX "referral_codes_affiliate_idx" ON "referral_codes" USING btree ("affiliate_id");