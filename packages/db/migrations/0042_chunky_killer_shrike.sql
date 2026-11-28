ALTER TABLE "programs" ADD COLUMN "minimum_payout_amount" bigint;--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "minimum_payout_currency" text;--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_minimum_payout_check" CHECK (("programs"."minimum_payout_amount" is null and "programs"."minimum_payout_currency" is null)
        or ("programs"."minimum_payout_amount" > 0 and "programs"."minimum_payout_currency" ~ '^[A-Z]{3}$'));