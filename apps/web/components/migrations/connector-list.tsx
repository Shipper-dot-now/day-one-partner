"use client";
import type { Schemas } from "@dop/api-client";
import { useState } from "react";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { QueryReadError } from "@/components/query-read-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { customerSummary } from "@/lib/customer-summary";
import { formatMoney } from "@/lib/money";
import { BalanceUpdate, canUpdateBalances } from "./balance-update";
import { ConnectorPrograms } from "./connector-programs";
import {
  useConnectorActions,
  useConnectorCompletion,
  useConnectors,
} from "./connector-queries";
import { canConfirmProgramTerms } from "./connector-state";
import { ConnectorSwitch } from "./connector-switch";
import { DeleteConnector } from "./delete-connector";
import { ImportProgress } from "./import-progress";
import { RestartConnector } from "./restart-connector";
import { SourcePayoutStep } from "./switch/source-payout-step";
import { sourceOptions } from "./values";

type Connector = Schemas["MigrationConnectorStatus"];
const labels: Record<Connector["status"], string> = {
  discovering: "Finding your records…",
  ready: "Ready to switch",
  switching: "Importing in the background…",
  completed: "Import complete",
  attention: "Import needs attention",
  failed: "Import paused",
  cancelled: "Cancelled",
};
export function ConnectorList({
  workspaceId,
  programs,
}: {
  workspaceId: string;
  programs: Schemas["Program"][];
}) {
  const [includeDismissed, setIncludeDismissed] = useState(false);
  const query = useConnectors(workspaceId, includeDismissed);
  useConnectorCompletion(workspaceId, query.data?.connectors);
  if (query.isPending) return <Skeleton className="h-20" />;
  if (query.isError)
    return (
      <QueryReadError
        subject="connected imports"
        retry={() => {
          void query.refetch();
        }}
      />
    );
  return (
    <section className="space-y-4" aria-label="Connected imports">
      {(query.data.hasDismissed || includeDismissed) && (
        <Button
          type="button"
          size="sm"
          variant="ghost"
          aria-pressed={includeDismissed}
          onClick={() => setIncludeDismissed(!includeDismissed)}
        >
          {includeDismissed
            ? "Hide dismissed imports"
            : "Show dismissed imports"}
        </Button>
      )}
      {query.data.connectors.map((item) => (
        <ConnectorCard
          key={item.id}
          workspaceId={workspaceId}
          item={item}
          programs={programs}
        />
      ))}
    </section>
  );
}
function ConnectorCard({
  workspaceId,
  item,
  programs,
}: {
  workspaceId: string;
  item: Connector;
  programs: Schemas["Program"][];
}) {
  const source = sourceOptions.find(
    (option) => option.value === item.source,
  )?.label;
  return (
    <section
      className="space-y-5 rounded-xl border bg-card p-5 md:p-7"
      data-testid={`connector-${item.id}`}
    >
      <div>
        <h2 className="font-semibold">
          {source} · {labels[item.status]}
        </h2>
      </div>
      <ConnectorSummary item={item} />
      <FormError error={item.error} />
      {canConfirmProgramTerms(item) && (
        <ConnectorPrograms
          workspaceId={workspaceId}
          connector={item}
          programs={programs}
        />
      )}
      {item.status === "ready" && item.fingerprint && (
        <ConnectorSwitch
          key={item.fingerprint}
          workspaceId={workspaceId}
          connectorId={item.id}
          fingerprint={item.fingerprint}
        />
      )}
      {item.issueCount > 0 && (
        <details>
          <summary className="cursor-pointer text-sm">
            {item.issueCount.toLocaleString()} records or settings need
            attention
          </summary>
          <ul className="mt-3 space-y-2 text-sm">
            {item.issues.map((issue) => (
              <li key={`${issue.id}:${issue.message}`}>
                {issue.kind} {issue.externalId}: {issue.message}
              </li>
            ))}
          </ul>
          <p className="mt-3 text-xs text-muted-foreground">
            Unresolved customer records remain inactive. Open customer review
            below to supply missing billing evidence.
          </p>
        </details>
      )}
      {["completed", "attention"].includes(item.status) && (
        <div className="space-y-2 text-sm">
          <p>
            Import processing has finished. Tracking has not been verified. Set
            it up and test a referred payment on the{" "}
            <a
              href={`/workspaces/${workspaceId}/tracking`}
              className="underline underline-offset-4"
            >
              Tracking page
            </a>{" "}
            before retiring the old integration. Existing subscriptions keep
            their billing schedule.
          </p>
          <p className="text-muted-foreground">
            Workspace owners and admins will receive an email when processing
            finishes.
          </p>
        </div>
      )}
      <ConnectorControls workspaceId={workspaceId} item={item} />
      {canUpdateBalances(item) && (
        <BalanceUpdate workspaceId={workspaceId} connectorId={item.id} />
      )}
      {item.cutoverAt &&
        !item.sourceStoppedAt &&
        ["failed", "cancelled", "completed", "attention"].includes(
          item.status,
        ) && (
          <ol>
            <SourcePayoutStep workspaceId={workspaceId} connector={item} />
          </ol>
        )}
    </section>
  );
}
function ConnectorSummary({ item }: { item: Connector }) {
  const working = ["discovering", "switching"].includes(item.status);
  return (
    <div className="space-y-2" role="status" aria-live="polite">
      <p>
        {recordCount(item.counts.promoters, "affiliate")},{" "}
        {recordCount(item.counts.customers, "customer")}
      </p>
      {item.totals.map((total) => (
        <p key={total.currency} className="text-sm">
          {formatMoney(total)} known unpaid commissions
          {BigInt(total.held) > 0n
            ? `, plus ${formatMoney({ amount: total.held, currency: total.currency })} held for review`
            : ""}
        </p>
      ))}
      <p className="text-sm">{customerSummary(item.counts)}</p>
      {item.counts.unverifiedCommissions > 0 && (
        <p className="text-sm text-muted-foreground">
          {item.counts.unverifiedCommissions.toLocaleString()} commission
          records have an unknown amount, currency or status and are not
          included in the known totals.
        </p>
      )}
      {working && (
        <>
          {item.progress && <ImportProgress progress={item.progress} />}
          <p className="text-sm text-muted-foreground">
            Work continues when you leave this page.
          </p>
        </>
      )}
      {item.cutoverAt && (
        <p className="text-xs text-muted-foreground">
          Cutover: {new Date(item.cutoverAt).toLocaleString()}
        </p>
      )}
    </div>
  );
}
function ConnectorControls({
  workspaceId,
  item,
}: {
  workspaceId: string;
  item: Connector;
}) {
  const { retry, visibility } = useConnectorActions(workspaceId, item.id);
  if (item.status === "switching") return null;
  const reading = item.status === "discovering";
  const retryLabel =
    item.status === "attention"
      ? "Recheck customer activation"
      : "Retry remaining records";
  return (
    <div className="space-y-3">
      <FormError error={retry.error ?? visibility.error} />
      <div className="flex flex-wrap gap-2">
        {["failed", "attention"].includes(item.status) && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            disabled={retry.isPending}
            onClick={() => {
              void submitWith(retry, undefined);
            }}
          >
            {retry.isPending ? "Retrying…" : retryLabel}
          </Button>
        )}
        <RestartConnector workspaceId={workspaceId} connector={item} />
        <DeleteConnector workspaceId={workspaceId} connector={item} />
        {!reading && (
          <Button
            type="button"
            size="sm"
            variant="ghost"
            disabled={visibility.isPending}
            onClick={() => {
              void submitWith(visibility, !item.dismissedAt);
            }}
          >
            {item.dismissedAt ? "Restore import" : "Dismiss import"}
          </Button>
        )}
      </div>
    </div>
  );
}

function recordCount(value: number, noun: string) {
  return `${value.toLocaleString()} ${noun}${value === 1 ? "" : "s"}`;
}
