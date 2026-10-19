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
export {
  CHECK_STATUSES,
  type CheckStatus,
  runSetupChecks,
  SETUP_CHECK_IDS,
  SETUP_FIXES,
  type SetupCheck,
  type SetupCheckId,
  type SetupFacts,
  type SetupFix,
  siteHost,
  timeAgo,
} from "./setup-check.ts";
export { slugify } from "./slug.ts";
export {
  clickToKeep,
  isLikelyBot,
  parseReferralToken,
  type ReferralToken,
} from "./tracking.ts";
