import type { MigrationRawRow, MigrationSource } from "@dop/db";

export type SourceCredentials = {
  apiKey: string;
  accountId?: string | undefined;
};
export type SourceTask = {
  resource: string;
  cursor: string | null;
  parentId?: string;
  context?: MigrationRawRow;
};
export type {
  SourceCommission,
  SourceConfiguration,
  SourceCustomer,
  SourceLink,
  SourcePayout,
  SourceProgram,
  SourcePromoter,
  SourceRecord,
  SourceRule,
} from "@dop/db";

import type { SourceRecord } from "@dop/db";
export type SourcePage = {
  records: SourceRecord[];
  next: SourceTask | null;
  tasks?: SourceTask[];
  accountId?: string;
};
export type SourceRequest = (
  path: string,
  query?: Record<string, string | string[]>,
) => Promise<{ body: unknown; headers: Headers }>;
export type SourcePageInput = { task: SourceTask; request: SourceRequest };
export type SourceAdapter = {
  source: MigrationSource;
  initialTasks: SourceTask[];
  readPage(input: SourcePageInput): Promise<SourcePage>;
};
