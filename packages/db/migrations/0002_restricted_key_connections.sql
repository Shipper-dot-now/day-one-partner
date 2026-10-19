ALTER TABLE "stripe_connections" ALTER COLUMN "access_token_ciphertext" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "stripe_connections" ALTER COLUMN "access_token_expires_at" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "stripe_connections" ALTER COLUMN "refresh_token_ciphertext" DROP NOT NULL;--> statement-breakpoint
ALTER TABLE "stripe_connections" ADD COLUMN "method" text DEFAULT 'app' NOT NULL;--> statement-breakpoint
ALTER TABLE "stripe_connections" ADD COLUMN "api_key_ciphertext" text;--> statement-breakpoint
ALTER TABLE "stripe_connections" ADD COLUMN "events_cursor" text;--> statement-breakpoint
ALTER TABLE "stripe_connections" ADD COLUMN "events_synced_at" timestamp with time zone;--> statement-breakpoint
ALTER TABLE "stripe_connections" ADD CONSTRAINT "stripe_connections_credentials_check" CHECK (("stripe_connections"."method" = 'app'
            and "stripe_connections"."access_token_ciphertext" is not null
            and "stripe_connections"."access_token_expires_at" is not null
            and "stripe_connections"."refresh_token_ciphertext" is not null
            and "stripe_connections"."api_key_ciphertext" is null)
        or ("stripe_connections"."method" = 'restricted_key'
            and "stripe_connections"."api_key_ciphertext" is not null
            and "stripe_connections"."access_token_ciphertext" is null
            and "stripe_connections"."refresh_token_ciphertext" is null));