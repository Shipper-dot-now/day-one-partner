import { z } from "@hono/zod-openapi";
import { MigrationInput, MigrationSummary } from "./json.ts";

export const ExportKind = z.enum(["promoters", "customers", "balances"]);
export const MigrationConfiguration = z
  .object({
    source: MigrationInput.shape.source,
    sourceAccount: MigrationInput.shape.sourceAccount,
    programId: MigrationInput.shape.programId,
    livemode: MigrationInput.shape.livemode,
    cutoverAt: MigrationInput.shape.cutoverAt,
    customerImportMode: z.enum(["profiles", "prepared"]).optional(),
    mapping: z.object({
      promoters: z.record(z.string().max(100), z.string().max(100)).optional(),
      customers: z.record(z.string().max(100), z.string().max(100)).optional(),
      balances: z.record(z.string().max(100), z.string().max(100)).optional(),
    }),
  })
  .openapi("MigrationConfiguration");
export const UploadCreate = z
  .object({
    id: z.uuid(),
    kind: ExportKind,
    source: MigrationInput.shape.source,
    filename: z.string().min(1).max(255),
    format: z.enum(["csv", "json"]),
    size: z.number().int().positive(),
  })
  .openapi("MigrationUploadCreate");
export const UploadPart = z
  .object({
    part: z.number().int().nonnegative(),
    data: z.base64().min(1).max(87_384),
  })
  .openapi("MigrationUploadPart");
export const UploadStatus = z
  .object({
    id: z.uuid(),
    kind: ExportKind,
    source: MigrationInput.shape.source,
    filename: z.string(),
    format: z.enum(["csv", "json"]),
    size: z.number(),
    bytes: z.number(),
    nextPart: z.number().int(),
    status: z.enum([
      "uploading",
      "queued",
      "reading",
      "ready",
      "retrying",
      "failed",
      "blocked",
    ]),
    records: z.number().int(),
    headers: z.array(z.string()),
    error: z.string().nullable(),
  })
  .openapi("MigrationUploadStatus");
export const MigrationUploadIds = z
  .object({
    promoters: z.uuid().optional(),
    customers: z.uuid().optional(),
    balances: z.uuid().optional(),
  })
  .refine(
    (value) => Object.values(value).some(Boolean),
    "Choose at least one export.",
  );
export const ImportCreate = z
  .object({
    id: z.uuid(),
    configuration: MigrationConfiguration,
    uploads: MigrationUploadIds,
  })
  .openapi("MigrationImportCreate");
export const ImportStatus = z
  .object({
    id: z.uuid(),
    configuration: MigrationConfiguration,
    uploads: MigrationUploadIds,
    status: z.enum([
      "queued",
      "validating",
      "ready",
      "importing",
      "completed",
      "retrying",
      "failed",
      "blocked",
    ]),
    phase: z.enum(["preview", "commit"]),
    fingerprint: z.string(),
    totalRecords: z.number().int(),
    processedRecords: z.number().int(),
    committedRecords: z.number().int(),
    summary: MigrationSummary,
    result: z.union([MigrationSummary, z.null()]),
    error: z.string().nullable(),
    createdAt: z.iso.datetime(),
    updatedAt: z.iso.datetime(),
    dismissedAt: z.iso.datetime().nullable(),
  })
  .openapi("MigrationImportStatus");
export const ImportList = z
  .object({ imports: z.array(ImportStatus), hasDismissed: z.boolean() })
  .openapi("MigrationImportList");
export const ImportApproval = z
  .object({ fingerprint: z.string().min(1) })
  .openapi("MigrationImportApproval");
export const ImportVisibility = z
  .object({ dismissed: z.boolean() })
  .openapi("MigrationImportVisibility");
