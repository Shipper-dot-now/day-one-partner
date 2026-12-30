CREATE TABLE "managed_payout_entries" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"funding_id" uuid NOT NULL,
	"payout_id" uuid NOT NULL,
	"kind" text NOT NULL,
	"amount" bigint NOT NULL,
	"currency" text NOT NULL,
	"idempotency_key" text NOT NULL,
	"external_id" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "managed_payout_entries_amount_check" CHECK ("managed_payout_entries"."amount" >= 0)
);
--> statement-breakpoint
CREATE TABLE "managed_payout_fundings" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"workspace_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"send_key" text NOT NULL,
	"currency" text NOT NULL,
	"amount" bigint NOT NULL,
	"fee" bigint NOT NULL,
	"external_id" text,
	"status" text DEFAULT 'pending' NOT NULL,
	"failure_reason" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "managed_payout_fundings_amount_check" CHECK ("managed_payout_fundings"."amount" > 0 and "managed_payout_fundings"."fee" >= 0)
);
--> statement-breakpoint
CREATE TABLE "managed_payout_recipients" (
	"user_id" text NOT NULL,
	"livemode" boolean NOT NULL,
	"external_id" text NOT NULL,
	"country" text NOT NULL,
	"status" text DEFAULT 'onboarding' NOT NULL,
	"requirements" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "managed_payout_recipients_user_id_livemode_pk" PRIMARY KEY("user_id","livemode")
);
--> statement-breakpoint
CREATE TABLE "managed_payout_tax_forms" (
	"id" uuid PRIMARY KEY DEFAULT uuidv7() NOT NULL,
	"user_id" text NOT NULL,
	"form_type" text NOT NULL,
	"status" text DEFAULT 'on_file' NOT NULL,
	"legal_name" text NOT NULL,
	"country" text NOT NULL,
	"tax_id_last4" text,
	"signed_at" timestamp with time zone NOT NULL,
	"expires_at" timestamp with time zone,
	"payload_ciphertext" text NOT NULL,
	"superseded_at" timestamp with time zone,
	CONSTRAINT "managed_payout_tax_forms_status_check" CHECK (("managed_payout_tax_forms"."status" = 'superseded') = ("managed_payout_tax_forms"."superseded_at" is not null))
);
--> statement-breakpoint
ALTER TABLE "managed_payout_entries" ADD CONSTRAINT "managed_payout_entries_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_payout_entries" ADD CONSTRAINT "managed_payout_entries_funding_id_managed_payout_fundings_id_fk" FOREIGN KEY ("funding_id") REFERENCES "public"."managed_payout_fundings"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_payout_entries" ADD CONSTRAINT "managed_payout_entries_payout_id_payouts_id_fk" FOREIGN KEY ("payout_id") REFERENCES "public"."payouts"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_payout_fundings" ADD CONSTRAINT "managed_payout_fundings_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_payout_recipients" ADD CONSTRAINT "managed_payout_recipients_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "managed_payout_tax_forms" ADD CONSTRAINT "managed_payout_tax_forms_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "managed_payout_entries_key" ON "managed_payout_entries" USING btree ("idempotency_key");--> statement-breakpoint
CREATE INDEX "managed_payout_entries_payout_idx" ON "managed_payout_entries" USING btree ("payout_id");--> statement-breakpoint
CREATE UNIQUE INDEX "managed_payout_fundings_send_key" ON "managed_payout_fundings" USING btree ("send_key","currency");--> statement-breakpoint
CREATE INDEX "managed_payout_fundings_workspace_idx" ON "managed_payout_fundings" USING btree ("workspace_id","livemode");--> statement-breakpoint
CREATE UNIQUE INDEX "managed_payout_recipients_external_key" ON "managed_payout_recipients" USING btree ("external_id");--> statement-breakpoint
CREATE UNIQUE INDEX "managed_payout_tax_forms_on_file_key" ON "managed_payout_tax_forms" USING btree ("user_id") WHERE "managed_payout_tax_forms"."status" = 'on_file';--> statement-breakpoint
-- What a company paid for managed payouts is append-only like the ledger:
-- a refund is a new entry, so any UPDATE or DELETE is a bug.
CREATE FUNCTION "managed_payout_entries_append_only"() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'managed_payout_entries is append-only; add a correcting entry instead (entry %)', OLD.id
    USING ERRCODE = 'restrict_violation';
END;
$$;--> statement-breakpoint
CREATE TRIGGER "managed_payout_entries_append_only" BEFORE UPDATE OR DELETE ON "managed_payout_entries"
  FOR EACH ROW EXECUTE FUNCTION "managed_payout_entries_append_only"();
