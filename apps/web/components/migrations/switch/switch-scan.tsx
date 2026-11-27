"use client";
import type { Schemas } from "@dop/api-client";
import { LoaderCircleIcon } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { formatMoney } from "@/lib/money";
import { ConnectorSwitch } from "../connector-switch";
import { ImportProgress } from "../import-progress";
import { RestartConnector } from "../restart-connector";
import { AffiliateStream } from "./affiliate-stream";
import { MoneyBack } from "./money-back";
import { sources } from "./sources";
import { StatusPill, TransferredTerms } from "./switch-parts";

type Connector = Schemas["MigrationConnectorStatus"];

/**
 * Step 2, while discovery runs and once it is ready: the money on the left,
 * what we found on the right, then one button. Counts tick up as the
 * connector list polls.
 */
export function SwitchScan({
  workspaceId,
  connector,
  overLimit,
}: {
  workspaceId: string;
  connector: Connector;
  overLimit: boolean;
}) {
  const info = sources[connector.source];
  const ready = connector.status === "ready";
  return (
    <section className="space-y-5" aria-labelledby="switch-scan-title">
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h2
            id="switch-scan-title"
            className="text-2xl font-semibold tracking-tight"
          >
            {ready ? (
              <Found connector={connector} />
            ) : (
              `Reading your ${info.name} account`
            )}
          </h2>
          <p className="mt-1 text-muted-foreground">
            Read only: nothing in {info.name} is changed or deleted, before or
            after you switch.
          </p>
        </div>
        <div className="flex items-start gap-2">
          <RestartConnector workspaceId={workspaceId} connector={connector} />
          <StatusPill done={ready}>
            {ready ? "Ready to switch" : "Finding your affiliates…"}
          </StatusPill>
        </div>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <MoneyBack source={connector.source} overLimit={overLimit} />
        <div className="flex flex-col gap-4">
          <Counts connector={connector} />
          {connector.progress && (
            <ImportProgress progress={connector.progress} />
          )}
          <AffiliateStream connector={connector} />
          <p className="text-sm text-muted-foreground">
            Original source links are preserved where supported. Verify them
            before retiring the old integration.
          </p>
        </div>
      </div>
      {ready && (
        <ReadyToSwitch workspaceId={workspaceId} connector={connector} />
      )}
    </section>
  );
}

function Found({ connector }: { connector: Connector }) {
  return (
    <>
      We found {connector.counts.promoters.toLocaleString()}{" "}
      {connector.counts.promoters === 1 ? "affiliate" : "affiliates"},{" "}
      {connector.counts.customers.toLocaleString()}{" "}
      {connector.counts.customers === 1 ? "referral" : "referrals"}
    </>
  );
}

/**
 * What discovery has found so far. While it's still reading, nothing found
 * yet is a shimmer and a growing count carries a spinner, so a 0 is only
 * ever shown once it's the real answer.
 */
function Counts({ connector }: { connector: Connector }) {
  const reading = connector.status === "discovering";
  return (
    <div role="status" aria-live="polite" aria-busy={reading}>
      <dl className="grid grid-cols-1 divide-y rounded-xl border bg-card sm:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1.6fr)] sm:divide-x sm:divide-y-0">
        <Count
          label="Affiliates"
          value={connector.counts.promoters}
          reading={reading}
          note={archivedNote(connector.counts.archivedPromoters)}
        />
        <Count
          label="Referrals"
          value={connector.counts.customers}
          reading={reading}
        />
        <div className="min-w-0 px-4 py-3">
          <dt className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            Owed to affiliates
          </dt>
          <dd className="text-2xl font-semibold tabular-nums tracking-tight">
            <Owed connector={connector} reading={reading} />
          </dd>
        </div>
      </dl>
    </div>
  );
}

function Owed({
  connector,
  reading,
}: {
  connector: Connector;
  reading: boolean;
}) {
  if (connector.totals.length > 0) {
    return connector.totals.map((total) => (
      // An amount never breaks across lines; each currency gets its own.
      <p key={total.currency} className="whitespace-nowrap">
        {formatMoney(total)}
      </p>
    ));
  }
  return reading ? <Reading /> : "Not verified";
}

/** A figure discovery hasn't reached yet. */
function Reading() {
  return (
    <>
      <Skeleton className="mt-1.5 h-7 w-16" />
      <span className="sr-only">Still counting</span>
    </>
  );
}

/** Archived affiliates come across too, but aren't counted as active. */
function archivedNote(archived: number) {
  return archived > 0 ? `+ ${archived.toLocaleString()} archived` : undefined;
}

function Count({
  label,
  value,
  reading,
  note,
}: {
  label: string;
  value: number;
  reading: boolean;
  note?: string;
}) {
  const shown = useTicker(value);
  return (
    <div className="min-w-0 px-4 py-3">
      <dt className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        {label}
      </dt>
      <dd className="flex items-center gap-2 break-words text-2xl font-semibold tabular-nums tracking-tight">
        {reading && value === 0 ? (
          <Reading />
        ) : (
          <>
            {shown.toLocaleString()}
            {reading && (
              <LoaderCircleIcon
                aria-hidden="true"
                className="size-4 animate-spin text-muted-foreground"
              />
            )}
          </>
        )}
      </dd>
      {note && <dd className="text-xs text-muted-foreground">{note}</dd>}
    </div>
  );
}

function ReadyToSwitch({
  workspaceId,
  connector,
}: {
  workspaceId: string;
  connector: Connector;
}) {
  const info = sources[connector.source];
  return (
    <div className="space-y-4 rounded-xl border bg-card p-5">
      <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        Transferred from {info.name}
      </span>
      <TransferredTerms connector={connector} />
      {connector.issueCount > 0 && (
        <p className="border-l-2 border-sun pl-3 text-sm text-muted-foreground">
          <b className="text-foreground">
            {connector.issueCount.toLocaleString()} records
          </b>{" "}
          or settings need a look. We'll keep them paused and import everything
          supported. Details stay available below.
        </p>
      )}
      {connector.fingerprint && (
        <ConnectorSwitch
          key={connector.fingerprint}
          workspaceId={workspaceId}
          connectorId={connector.id}
          fingerprint={connector.fingerprint}
          update={Boolean(connector.cutoverAt)}
        />
      )}
      <p className="text-sm text-muted-foreground">
        Payouts stay on hold here until you turn them off in {info.name}.
        Existing Stripe subscriptions keep billing as usual.
      </p>
    </div>
  );
}

/** Eases a polled count up to its new value instead of jumping. */
function useTicker(target: number) {
  const [shown, setShown] = useState(target);
  const from = useRef(target);
  useEffect(() => {
    const start = from.current;
    if (start === target) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      from.current = target;
      setShown(target);
      return;
    }
    const began = performance.now();
    let frame = 0;
    const tick = (now: number) => {
      const progress = Math.min(1, (now - began) / 1200);
      const value = Math.round(
        start + (target - start) * (1 - (1 - progress) ** 3),
      );
      from.current = value;
      setShown(value);
      if (progress < 1) frame = requestAnimationFrame(tick);
    };
    frame = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame);
  }, [target]);
  return shown;
}
