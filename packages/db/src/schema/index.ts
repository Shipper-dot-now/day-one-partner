import { affiliateCommissionRules } from "./affiliate-commission-rules.ts";
import * as affiliates from "./affiliates.ts";
import * as aiCredentials from "./ai-credentials.ts";
import { announcementSubscriptions, announcements } from "./announcements.ts";
import { apiKeys } from "./api-keys.ts";
import * as auth from "./auth.ts";
import * as billing from "./billing.ts";
import * as billingCheckouts from "./billing-checkouts.ts";
import { commissionAdjustments } from "./commission-adjustments.ts";
import { commissionExclusions } from "./commission-exclusions.ts";
import * as commissions from "./commissions.ts";
import { companyPayoutDetails } from "./company-payout-details.ts";
import { customDomains } from "./custom-domains.ts";
import { customerCards } from "./customer-cards.ts";
import * as embed from "./embed.ts";
import * as events from "./events.ts";
import {
  customerMigrationPayments,
  importedCustomers,
} from "./imported-customers.ts";
import * as jobs from "./jobs.ts";
import * as managedPayouts from "./managed-payouts.ts";
import * as connectors from "./migration-connectors.ts";
import {
  migrationImportKeys,
  migrationImportRows,
  migrationImports,
} from "./migration-imports.ts";
import {
  migrationUploadChunks,
  migrationUploadRows,
  migrationUploads,
} from "./migration-uploads.ts";
import * as migrations from "./migrations.ts";
import { moneyLocks } from "./money-locks.ts";
import { payoutProfileChanges } from "./payout-profile-changes.ts";
import * as payouts from "./payouts.ts";
import * as programFiles from "./program-files.ts";
import * as promo from "./promo.ts";
import * as promotionCodes from "./promotion-codes.ts";
import { providerConnections } from "./provider-connections.ts";
import { rateLimits } from "./rate-limits.ts";
import { siteSignInCodes } from "./site-sign-in-codes.ts";
import * as stripe from "./stripe.ts";
import * as tracking from "./tracking.ts";
import { webhookDeliveries, webhookEndpoints } from "./webhooks.ts";
import { workspaceBrands } from "./workspace-brands.ts";

/** Every table, for the Drizzle client's relational queries. */
export const schema = {
  ...affiliates,
  affiliateCommissionRules,
  announcements,
  announcementSubscriptions,
  aiCredentials: aiCredentials.aiCredentials,
  apiKeys,
  ...auth,
  ...billing,
  ...billingCheckouts,
  ...commissions,
  commissionAdjustments,
  commissionExclusions,
  companyPayoutDetails,
  customerCards,
  customDomains,
  ...embed,
  ...events,
  queueJobs: jobs.queueJobs,
  queueScheduleRuns: jobs.queueScheduleRuns,
  importedCustomers,
  customerMigrationPayments,
  ...migrations,
  managedPayoutRecipients: managedPayouts.managedPayoutRecipients,
  managedPayoutTaxForms: managedPayouts.managedPayoutTaxForms,
  managedPayoutFundings: managedPayouts.managedPayoutFundings,
  managedPayoutEntries: managedPayouts.managedPayoutEntries,
  moneyLocks,
  migrationConnectors: connectors.migrationConnectors,
  migrationConnectorRecords: connectors.migrationConnectorRecords,
  migrationUploads,
  migrationUploadChunks,
  migrationUploadRows,
  migrationImports,
  migrationImportRows,
  migrationImportKeys,
  ...payouts,
  payoutProfileChanges,
  ...programFiles,
  ...promo,
  ...promotionCodes,
  providerConnections,
  rateLimits,
  ...stripe,
  ...tracking,
  webhookEndpoints,
  webhookDeliveries,
  siteSignInCodes,
  workspaceBrands,
};

/** The tables Better Auth's Drizzle adapter reads and writes. */
export const authTables = auth;
