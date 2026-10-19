ALTER TABLE "stripe_connections" DROP CONSTRAINT "stripe_connections_credentials_check";--> statement-breakpoint
ALTER TABLE "stripe_connections" ADD COLUMN "revocation_reason" text;--> statement-breakpoint
-- Connections revoked before this change still hold credentials: delete them,
-- as every revocation now does. Until now only an uninstall revoked one.
UPDATE "stripe_connections" SET "revocation_reason" = 'uninstalled', "access_token_ciphertext" = NULL, "refresh_token_ciphertext" = NULL, "api_key_ciphertext" = NULL WHERE "status" = 'revoked';--> statement-breakpoint
ALTER TABLE "stripe_connections" ADD CONSTRAINT "stripe_connections_credentials_check" CHECK (("stripe_connections"."status" = 'revoked'
            and "stripe_connections"."revocation_reason" is not null
            and "stripe_connections"."access_token_ciphertext" is null
            and "stripe_connections"."refresh_token_ciphertext" is null
            and "stripe_connections"."api_key_ciphertext" is null)
        or ("stripe_connections"."status" = 'active'
            and "stripe_connections"."revocation_reason" is null
            and "stripe_connections"."method" = 'app'
            and "stripe_connections"."access_token_ciphertext" is not null
            and "stripe_connections"."access_token_expires_at" is not null
            and "stripe_connections"."refresh_token_ciphertext" is not null
            and "stripe_connections"."api_key_ciphertext" is null)
        or ("stripe_connections"."status" = 'active'
            and "stripe_connections"."revocation_reason" is null
            and "stripe_connections"."method" = 'restricted_key'
            and "stripe_connections"."api_key_ciphertext" is not null
            and "stripe_connections"."access_token_ciphertext" is null
            and "stripe_connections"."refresh_token_ciphertext" is null));