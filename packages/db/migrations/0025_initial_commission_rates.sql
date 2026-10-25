ALTER TABLE "programs" ADD COLUMN "commission_initial_basis_points" integer;--> statement-breakpoint
ALTER TABLE "programs" ADD COLUMN "commission_initial_payments" integer;--> statement-breakpoint
ALTER TABLE "programs" ADD CONSTRAINT "programs_commission_initial_check" CHECK (("programs"."commission_initial_basis_points" is null and "programs"."commission_initial_payments" is null)
        or ("programs"."commission_type" = 'percentage'
          and "programs"."commission_duration" <> 'once'
          and "programs"."commission_initial_basis_points" is not null
          and "programs"."commission_initial_payments" is not null
          and "programs"."commission_initial_basis_points" between 1 and 10000
          and "programs"."commission_initial_payments" between 1 and 10000));