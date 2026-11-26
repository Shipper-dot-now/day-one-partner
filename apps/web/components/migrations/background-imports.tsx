"use client";
import type { Schemas } from "@dop/api-client";
import { useState } from "react";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { QueryReadError } from "@/components/query-read-error";
import { Button } from "@/components/ui/button";
import { useMigrationJobs, useMigrationRetry } from "./background-queries";
import { ImportVisibility } from "./import-visibility";
import { MigrationPreview } from "./preview";
import { sourceOptions } from "./values";

type Import = Schemas["MigrationImportStatus"];
export function BackgroundImports({
  workspaceId,
  programs,
}: {
  workspaceId: string;
  programs: Schemas["Program"][];
}) {
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const query = useMigrationJobs(workspaceId, includeDismissed);
  if (query.isError)
    return (
      <QueryReadError
        subject="background imports"
        retry={() => {
          void query.refetch();
        }}
      />
    );
  if (!query.data || (!query.data.imports.length && !query.data.hasDismissed))
    return null;
  return (
    <section className="space-y-4" aria-label="Background imports">
      <div>
        <h2 className="font-semibold">Background imports</h2>
        <p className="text-muted-foreground text-sm">
          Work continues when you leave this page. Each saved batch is kept if a
          later batch needs attention.
        </p>
      </div>
      {(query.data.hasDismissed || includeDismissed) && (
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-pressed={includeDismissed}
          onClick={() => setIncludeDismissed(!includeDismissed)}
        >
          {includeDismissed
            ? "Hide dismissed imports"
            : "Show dismissed imports"}
        </Button>
      )}
      {!query.data.imports.length && (
        <p className="text-muted-foreground text-sm">
          No imports to show. Dismissed imports are kept for review.
        </p>
      )}
      {query.data.imports.map((item, index) => (
        <ImportCard
          key={item.id}
          latest={index === 0}
          item={item}
          workspaceId={workspaceId}
          program={
            programs.find(
              (program) => program.id === item.configuration.programId,
            )?.name ?? "Unavailable program"
          }
        />
      ))}
    </section>
  );
}
function ImportCard({
  item,
  workspaceId,
  program,
  latest,
}: {
  item: Import;
  workspaceId: string;
  program: string;
  latest: boolean;
}) {
  const source = sourceOptions.find(
    (option) => option.value === item.configuration.source,
  )?.label;
  return (
    <details
      open={
        latest ||
        [
          "queued",
          "validating",
          "importing",
          "retrying",
          "failed",
          "blocked",
        ].includes(item.status)
      }
      className="rounded-xl border bg-card p-5"
      data-testid={`import-${item.id}`}
    >
      <summary className="cursor-pointer text-sm font-medium">
        {source} · {item.configuration.sourceAccount} · {statusText(item)}
        {item.dismissedAt && " · Dismissed"}
      </summary>
      <div className="mt-4 space-y-4">
        <p className="text-muted-foreground text-sm">
          {program} · {item.configuration.livemode ? "Live" : "Test"} mode ·
          Cutover {new Date(item.configuration.cutoverAt).toLocaleString()}
        </p>
        <ImportProgress item={item} />
        {item.status === "ready" && (
          <MigrationPreview workspaceId={workspaceId} item={item} />
        )}
        {["failed", "blocked"].includes(item.status) && (
          <RetryImport workspaceId={workspaceId} item={item} />
        )}
        {item.status === "completed" && (
          <p role="status">
            Import complete. Compare source counts and balances before
            completing your switch. Existing users can sign in; new affiliates
            can use Forgot password to set their password.
          </p>
        )}
        <ImportVisibility workspaceId={workspaceId} item={item} />
      </div>
    </details>
  );
}
function ImportProgress({ item }: { item: Import }) {
  const count =
    item.phase === "preview" ? item.processedRecords : item.committedRecords;
  const summary = item.phase === "commit" ? item.result : item.summary;
  return (
    <div className="space-y-2" role="status">
      <p className="text-sm">
        {item.phase === "preview" ? "Checked" : "Processed"}{" "}
        {count.toLocaleString()} of {item.totalRecords.toLocaleString()} records
      </p>
      <progress
        className="h-2 w-full accent-primary"
        value={count}
        max={item.totalRecords}
        aria-label={
          item.phase === "preview" ? "Preview progress" : "Import progress"
        }
      />
      {summary && item.phase === "commit" && (
        <p className="text-muted-foreground text-sm">
          Saved {summary.promoters} affiliates, {summary.customers} customers
          and {summary.balances} opening balances. Skipped {summary.skipped}{" "}
          records already imported.
        </p>
      )}
    </div>
  );
}
function RetryImport({
  item,
  workspaceId,
}: {
  item: Import;
  workspaceId: string;
}) {
  const retry = useMigrationRetry(workspaceId);
  return (
    <div className="space-y-3">
      <FormError error={item.error} />
      <FormError error={retry.error} />
      <p className="text-muted-foreground text-sm">{failureMessage(item)}</p>
      {item.status === "failed" && (
        <Button
          type="button"
          variant="outline"
          disabled={retry.isPending}
          onClick={() => {
            void submitWith(retry, item.id);
          }}
        >
          {retry.isPending ? "Queueing retry…" : "Retry remaining records"}
        </Button>
      )}
    </div>
  );
}
function statusText(item: Import) {
  if (item.status === "ready") return "Ready to review";
  if (item.status === "completed") return "Completed";
  if (["failed", "blocked"].includes(item.status)) return "Needs attention";
  if (item.status === "retrying") return "Retrying in background";
  if (item.status === "queued") return "Queued";
  return item.phase === "preview" ? "Checking records" : "Importing records";
}

function failureMessage(item: Import) {
  const saved =
    item.phase === "commit"
      ? "Completed batches remain saved."
      : "Preview has not saved users, referrals or balances.";
  if (item.status === "blocked")
    return `${saved} Correct the export and prepare a new preview. Retrying the same file would repeat this error.`;
  return `${saved} Retry continues from the last saved batch without repeating those records.`;
}
