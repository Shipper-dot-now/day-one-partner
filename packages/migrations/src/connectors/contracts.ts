import { z } from "@hono/zod-openapi";
import { MigrationSource } from "../json.ts";

export const ConnectorCreate = z
  .object({
    id: z.uuid(),
    source: MigrationSource,
    apiKey: z.string().trim().min(1).max(4096),
    accountId: z.string().trim().min(1).max(200).optional(),
  })
  .refine(
    (v) => v.source !== "firstpromoter" || Boolean(v.accountId),
    "FirstPromoter requires the Account ID shown beside its API keys.",
  )
  .refine(
    (v) => v.source === "firstpromoter" || v.accountId === undefined,
    "Account ID is only needed for FirstPromoter. Other source accounts are identified automatically.",
  )
  .openapi("MigrationConnectorCreate");
/** The source's key again, to read an already-switched import once more. */
export const ConnectorRefresh = z
  .object({
    apiKey: z.string().trim().min(1).max(4096),
    accountId: z.string().trim().min(1).max(200).optional(),
  })
  .openapi("MigrationConnectorRefresh");
const Rule = z.object({
  commissionType: z.enum(["percentage", "flat"]),
  basisPoints: z.number().int().nullable(),
  amount: z.string().nullable(),
  currency: z.string().nullable(),
  duration: z.enum(["once", "months", "lifetime"]),
  months: z.number().int().nullable(),
  cookieDays: z.number().int(),
  holdDays: z.number().int(),
  attribution: z.enum(["first_click", "last_click"]).nullable(),
  initialReward: z
    .object({ basisPoints: z.number().int(), payments: z.number().int() })
    .nullable()
    .optional(),
});
export const ConnectorProgram = z.object({
  id: z.string(),
  name: z.string(),
  destinationProgramId: z.uuid().nullable(),
  rule: Rule.nullable(),
  issues: z.array(z.string()),
  blockingReasons: z.array(z.string()),
});
const Done = z.object({ done: z.number().int(), total: z.number().int() });
export const ConnectorStatus = z
  .object({
    id: z.uuid(),
    source: MigrationSource,
    status: z.enum([
      "discovering",
      "ready",
      "switching",
      "completed",
      "attention",
      "failed",
      "cancelled",
    ]),
    phase: z.string(),
    sourceAccount: z.string().nullable(),
    fingerprint: z.string().nullable(),
    counts: z.object({
      programs: z.number().int(),
      /** Active affiliates: archived ones are counted apart. */
      promoters: z.number().int(),
      archivedPromoters: z.number().int(),
      customers: z.number().int(),
      commissions: z.number().int(),
      imported: z.number().int(),
      importedPromoters: z.number().int(),
      importedCustomers: z.number().int(),
      activeCustomers: z.number().int(),
      queuedCustomers: z.number().int(),
      pendingReviewCustomers: z.number().int(),
      /** Signed up but never paid at the source: kept, not for review. */
      awaitingPaymentCustomers: z.number().int(),
      cancelledCustomers: z.number().int(),
      unverifiedCommissions: z.number().int(),
    }),
    totals: z.array(
      z.object({ currency: z.string(), amount: z.string(), held: z.string() }),
    ),
    issueCount: z.number().int(),
    issues: z.array(
      z.object({
        id: z.uuid(),
        kind: z.string(),
        externalId: z.string(),
        message: z.string(),
      }),
    ),
    programs: z.array(ConnectorProgram),
    recentAffiliates: z
      .array(
        z.object({
          id: z.string(),
          name: z.string(),
          customers: z.number().int(),
          totals: z.array(
            z.object({
              currency: z.string(),
              amount: z.string(),
              held: z.string(),
            }),
          ),
        }),
      )
      .default([]),
    /** Null unless the import is running. */
    progress: z
      .object({
        /** Seconds since the import last moved on. */
        idleSeconds: z.number().int(),
        /** What it's reading from the source; null once it's done reading. */
        reading: z
          .object({
            resource: z.string(),
            /** Null when the source pages by cursor rather than number. */
            page: z.number().int().nullable(),
            /** Lookups of this list still queued, one per affiliate for links. */
            left: z.number().int(),
          })
          .nullable(),
        /** The current step's records; null for a step with none to count. */
        step: Done.nullable(),
        /** Every record the import works through; null while reading. */
        overall: Done.nullable(),
      })
      .nullable(),
    cutoverAt: z.iso.datetime().nullable(),
    sourceStoppedAt: z.iso.datetime().nullable(),
    /** When its affiliates were emailed their new dashboard link. */
    affiliatesToldAt: z.iso.datetime().nullable(),
    /** How many people that email goes to: approved affiliates it brought in. */
    affiliatesToTell: z.number().int(),
    error: z.string().nullable(),
    createdAt: z.iso.datetime(),
    dismissedAt: z.iso.datetime().nullable(),
  })
  .openapi("MigrationConnectorStatus");
export const ConnectorList = z
  .object({ connectors: z.array(ConnectorStatus), hasDismissed: z.boolean() })
  .openapi("MigrationConnectorList");
export const ConnectorSwitch = z
  .object({
    fingerprint: z.string().min(1),
    commissionEmails: z.boolean().default(true).openapi({
      description:
        "Whether affiliates of the imported programs are emailed when they earn. Turn off to try the import without affiliates hearing from us; each program's setting can be turned on later.",
    }),
    confirmSourceStopped: z.literal(true).optional().openapi({
      deprecated: true,
      description:
        "Accepted for older clients. Payouts remain held until the post-import source-stopped confirmation.",
    }),
  })
  .openapi("MigrationConnectorSwitch");
export const ConnectorSourceStopped = z
  .object({ confirmed: z.literal(true) })
  .openapi("MigrationConnectorSourceStopped");
export const ConnectorTellAffiliates = z
  .object({ confirmed: z.literal(true) })
  .openapi("MigrationConnectorTellAffiliates");
export const ConnectorProgramMapping = z
  .object({
    sourceProgramId: z.string().min(1).max(200),
    destinationProgramId: z.uuid(),
    confirmMatchingTerms: z.literal(true),
  })
  .openapi("MigrationConnectorProgramMapping");
export const ConnectorVisibility = z
  .object({ dismissed: z.boolean() })
  .openapi("MigrationConnectorVisibility");

export const ConnectorTerms = z
  .object({
    sourceProgramId: z.string().min(1),
    attribution: z.enum(["first_click", "last_click"]),
    confirmMatchingTerms: z.literal(true),
  })
  .openapi("MigrationConnectorTerms");
