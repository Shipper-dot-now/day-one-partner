import type { Program } from "@dop/db";
import { fingerprint } from "../records.ts";
export function destinationFingerprint(program: Program) {
  return fingerprint({
    commissionType: program.commissionType,
    basisPoints: program.commissionBasisPoints,
    amount: program.commissionAmount?.toString() ?? null,
    currency: program.commissionCurrency,
    duration: program.commissionDuration,
    months: program.commissionMonths,
    initialBasisPoints: program.commissionInitialBasisPoints,
    initialPayments: program.commissionInitialPayments,
    attribution: program.attribution,
    cookieDays: program.cookieDays,
    holdDays: program.holdDays,
    websiteUrl: program.websiteUrl,
  });
}
