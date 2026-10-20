export {
  type AffiliateDecision,
  type AffiliateStatus,
  decideAffiliate,
} from "./affiliate-status.ts";
export {
  type CommissionDuration,
  type CommissionReward,
  type CommissionRule,
  commissionRuleProblems,
} from "./commission-rule.ts";
export { minorUnitDigits, parseMoney, toDecimalString } from "./currency.ts";
export type { Money } from "./money.ts";
export { add, applyRate, money, negate, subtract } from "./money.ts";
export {
  normalizeReferralCode,
  referralLink,
  suggestReferralCode,
} from "./referral-code.ts";
export { slugify } from "./slug.ts";
export {
  addDays,
  conversionRate,
  type Day,
  type DayCount,
  dailySeries,
  isTimeZone,
  localDay,
  type StatsDay,
  type StatsTotals,
  statsWindow,
  totals,
} from "./stats.ts";
export {
  clickToKeep,
  isLikelyBot,
  parseReferralToken,
  type ReferralToken,
} from "./tracking.ts";
