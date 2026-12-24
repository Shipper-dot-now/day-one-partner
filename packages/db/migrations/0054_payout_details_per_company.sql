CREATE TABLE "company_payout_details" (
	"workspace_id" text NOT NULL,
	"user_id" text NOT NULL,
	"imported_method" text,
	"imported_email" text,
	"imported_account_name" text,
	"shared_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "company_payout_details_workspace_id_user_id_pk" PRIMARY KEY("workspace_id","user_id"),
	CONSTRAINT "company_payout_details_imported_check" CHECK (num_nulls("company_payout_details"."imported_method", "company_payout_details"."imported_email", "company_payout_details"."imported_account_name") in (0, 3)),
	CONSTRAINT "company_payout_details_length_check" CHECK (char_length("company_payout_details"."imported_email") between 3 and 254 and char_length("company_payout_details"."imported_account_name") between 1 and 100)
);
--> statement-breakpoint
ALTER TABLE "payout_profiles" ADD COLUMN "confirmed_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "company_payout_details" ADD CONSTRAINT "company_payout_details_workspace_id_organization_id_fk" FOREIGN KEY ("workspace_id") REFERENCES "public"."organization"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "company_payout_details" ADD CONSTRAINT "company_payout_details_user_id_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."user"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX "company_payout_details_user_idx" ON "company_payout_details" USING btree ("user_id");--> statement-breakpoint
-- Until now everyone's payout details sat in one row per person, whoever put
-- them there. An import wrote its promoter's details in the same transaction
-- as its promoter record, so the two share a creation time to the microsecond;
-- details changed since were saved by the person. Details an import wrote and
-- nobody changed become that one company's.
INSERT INTO "company_payout_details" ("workspace_id", "user_id", "imported_method", "imported_email", "imported_account_name", "created_at")
SELECT DISTINCT ON (p."user_id") a."workspace_id", p."user_id", p."method", p."email", p."account_name", p."created_at"
FROM "payout_profiles" p
JOIN "affiliates" a ON a."user_id" = p."user_id"
JOIN "migration_records" r ON r."kind" = 'promoter' AND r."target_id" = a."id"::text AND r."workspace_id" = a."workspace_id"
WHERE r."created_at" = p."created_at" AND p."updated_at" = p."created_at"
ORDER BY p."user_id", r."id"
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- The rest count as the person's own only if their email is verified: without
-- that they could never sign in to enter any. Anything else stays unconfirmed:
-- kept, but no longer used or shown until they enter their details.
UPDATE "payout_profiles" p SET "confirmed_at" = p."updated_at"
FROM "user" u
WHERE u."id" = p."user_id" AND u."email_verified"
  AND NOT EXISTS (
    SELECT 1 FROM "company_payout_details" c
    WHERE c."user_id" = p."user_id" AND c."imported_email" IS NOT NULL
  );--> statement-breakpoint
-- Someone several companies imported had room for one address, from whichever
-- came first. Each of the others gets the one its own import read, from its
-- own records and nobody else's: unless the person has entered their own
-- since, which stands. Cleaned the way an import does it.
INSERT INTO "company_payout_details" ("workspace_id", "user_id", "imported_method", "imported_email", "imported_account_name")
SELECT DISTINCT ON (a."workspace_id", a."user_id") a."workspace_id", a."user_id", paid."method", paid."email", paid."name"
FROM "migration_records" r
JOIN "affiliates" a ON a."id"::text = r."target_id" AND a."workspace_id" = r."workspace_id"
JOIN "migration_connectors" c ON c."workspace_id" = r."workspace_id" AND c."source" = r."source" AND c."source_account" = r."source_account" AND c."livemode" = r."livemode"
JOIN "migration_connector_records" s ON s."connector_id" = c."id" AND s."kind" = 'promoter' AND s."program_key" || ':' || s."external_id" = r."external_id"
LEFT JOIN "migration_connector_records" m ON m."connector_id" = c."id" AND m."kind" = 'configuration' AND m."external_id" = 'payout-method:' || s."external_id" AND m."program_key" = 'account'
CROSS JOIN LATERAL (
  SELECT coalesce(s."data" #>> '{promoter,payout,method}', m."data" #>> '{original,method}') AS "method",
    lower(btrim(coalesce(s."data" #>> '{promoter,payout,email}', m."data" #>> '{original,email}'))) AS "email",
    left(s."data" #>> '{promoter,name}', 100) AS "name"
) paid
WHERE r."kind" = 'promoter'
  AND paid."method" IN ('paypal', 'wise')
  AND char_length(paid."email") <= 254
  AND paid."email" ~ '^[^[:space:]@]{1,64}@[^[:space:]@]+[.][^[:space:]@]{2,}$'
  AND char_length(paid."name") > 0
  AND NOT EXISTS (SELECT 1 FROM "payout_profiles" p WHERE p."user_id" = a."user_id" AND p."confirmed_at" IS NOT NULL)
ORDER BY a."workspace_id", a."user_id", s."processed" DESC, r."id", s."id"
ON CONFLICT DO NOTHING;--> statement-breakpoint
-- A company keeps seeing them if the person joined it: they applied before
-- (or without) the company importing or enrolling them, or accepted later.
-- When that can't be told, they're asked once in their portal.
INSERT INTO "company_payout_details" ("workspace_id", "user_id", "shared_at")
SELECT a."workspace_id", a."user_id", min(a."applied_at")
FROM "affiliates" a
LEFT JOIN LATERAL (
  SELECT min(named."at") AS "at", bool_or(named."accepted") AS "accepted" FROM (
    SELECT r."created_at" AS "at", false AS "accepted" FROM "migration_records" r
    WHERE r."kind" = 'promoter' AND r."target_id" = a."id"::text AND r."workspace_id" = a."workspace_id"
    UNION ALL
    SELECT e."created_at", coalesce(e."confirmed_at" > e."created_at" + interval '1 minute', false) FROM "embed_identities" e
    WHERE e."affiliate_id" = a."id"
  ) named
) company ON true
WHERE a."application_note" IS NOT NULL OR company."at" IS NULL OR a."applied_at" < company."at" OR company."accepted"
GROUP BY a."workspace_id", a."user_id"
ON CONFLICT ("workspace_id", "user_id") DO UPDATE SET "shared_at" = excluded."shared_at";
