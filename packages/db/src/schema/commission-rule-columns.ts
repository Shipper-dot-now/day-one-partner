import { sql } from "drizzle-orm";
import {
  type AnyPgColumn,
  bigint,
  check,
  integer,
  text,
} from "drizzle-orm/pg-core";

/**
 * The columns that store a commission rule (see commissionRuleOf). Programs
 * and affiliates' custom rates use the same ones, so one reader serves both.
 */
export function commissionRuleColumns() {
  return {
    commissionType: text({ enum: ["percentage", "flat"] }).notNull(),
    /** Percentage commissions, in basis points (2_000 = 20%). */
    commissionBasisPoints: integer(),
    /** Flat commissions, in the currency's minor unit. */
    commissionAmount: bigint({ mode: "bigint" }),
    commissionCurrency: text(),
    commissionDuration: text({ enum: ["once", "months", "lifetime"] })
      .notNull()
      .default("once"),
    commissionMonths: integer(),
    /** Optional initial percentage, selected by successful payment ordinal. */
    commissionInitialBasisPoints: integer(),
    commissionInitialPayments: integer(),
  };
}

type RuleColumns = Record<
  keyof ReturnType<typeof commissionRuleColumns>,
  AnyPgColumn
>;

/** The database refuses a rule the commission engine couldn't apply. */
export function commissionRuleChecks(table: string, columns: RuleColumns) {
  return [
    check(
      `${table}_commission_reward_check`,
      sql`(${columns.commissionType} = 'percentage'
            and ${columns.commissionBasisPoints} between 1 and 10000
            and ${columns.commissionAmount} is null
            and ${columns.commissionCurrency} is null)
        or (${columns.commissionType} = 'flat'
            and ${columns.commissionAmount} > 0
            and ${columns.commissionCurrency} ~ '^[A-Z]{3}$'
            and ${columns.commissionBasisPoints} is null)`,
    ),
    check(
      `${table}_commission_duration_check`,
      sql`(${columns.commissionDuration} = 'months') = (${columns.commissionMonths} is not null)
        and coalesce(${columns.commissionMonths} between 1 and 120, true)`,
    ),
    check(
      `${table}_commission_initial_check`,
      sql`(${columns.commissionInitialBasisPoints} is null and ${columns.commissionInitialPayments} is null)
        or (${columns.commissionType} = 'percentage'
          and ${columns.commissionDuration} <> 'once'
          and ${columns.commissionInitialBasisPoints} is not null
          and ${columns.commissionInitialPayments} is not null
          and ${columns.commissionInitialBasisPoints} between 1 and 10000
          and ${columns.commissionInitialPayments} between 1 and 10000)`,
    ),
  ];
}
