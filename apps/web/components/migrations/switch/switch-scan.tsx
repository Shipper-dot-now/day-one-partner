"use client";
import type { Schemas } from "@dop/api-client";
import { useEffect, useRef, useState } from "react";
import { formatMoney } from "@/lib/money";
import { ConnectorPrograms } from "../connector-programs";
import { programNeedsConfirmation } from "../connector-state";
import { ConnectorSwitch } from "../connector-switch";
import { MoneyBack } from "./money-back";
import { sources } from "./sources";
import { SwitchEvidence } from "./switch-evidence";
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
  programs,
  overLimit,
}: {
  workspaceId: string;
  connector: Connector;
  programs: Schemas["Program"][];
  overLimit: boolean;
}) {
  const info = sources[connector.source];
  const ready = connector.status === "ready";
  const blocked = connector.programs.some(programNeedsConfirmation);
  const readyLabel = blocked ? "Review program terms" : "Ready to switch";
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
            Nothing changes in {info.name} until you switch.
          </p>
        </div>
        <StatusPill done={ready && !blocked}>
          {ready ? readyLabel : "Finding your affiliates…"}
        </StatusPill>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">
        <MoneyBack source={connector.source} overLimit={overLimit} />
        <div className="flex flex-col gap-4">
          <Counts connector={connector} />
          <SwitchEvidence connector={connector} />
          <p className="text-sm text-muted-foreground">
            Original source links are preserved where supported. Verify them
            before retiring the old integration.
          </p>
        </div>
      </div>
      {ready && (
        <ReadyToSwitch
          workspaceId={workspaceId}
          connector={connector}
          programs={programs}
        />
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
      {connector.counts.customers === 1 ? "customer" : "customers"}
    </>
  );
}

function Counts({ connector }: { connector: Connector }) {
  return (
    <div role="status" aria-live="polite">
      <dl className="grid grid-cols-1 divide-y rounded-xl border bg-card sm:grid-cols-3 sm:divide-x sm:divide-y-0">
        <Count label="Affiliates" value={connector.counts.promoters} />
        <Count
          label="Customers they referred"
          value={connector.counts.customers}
        />
        <div className="min-w-0 px-4 py-3">
          <dt className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            Owed to affiliates
          </dt>
          <dd className="break-words text-2xl font-semibold tabular-nums tracking-tight">
            {connector.totals.length
              ? connector.totals.map((total) => (
                  <p key={total.currency}>{formatMoney(total)}</p>
                ))
              : "Not verified"}
          </dd>
        </div>
      </dl>
    </div>
  );
}

function Count({ label, value }: { label: string; value: number }) {
  const shown = useTicker(value);
  return (
    <div className="min-w-0 px-4 py-3">
      <dt className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        {label}
      </dt>
      <dd className="break-words text-2xl font-semibold tabular-nums tracking-tight">
        {shown.toLocaleString()}
      </dd>
    </div>
  );
}

function ReadyToSwitch({
  workspaceId,
  connector,
  programs,
}: {
  workspaceId: string;
  connector: Connector;
  programs: Schemas["Program"][];
}) {
  const info = sources[connector.source];
  const blocked = connector.programs.some(programNeedsConfirmation);
  return (
    <div className="space-y-4 rounded-xl border bg-card p-5">
      <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
        Transferred from {info.name}
      </span>
      <TransferredTerms connector={connector} />
      {blocked && (
        <ConnectorPrograms
          workspaceId={workspaceId}
          connector={connector}
          programs={programs}
        />
      )}
      {connector.issueCount > 0 && (
        <p className="border-l-2 border-sun pl-3 text-sm text-muted-foreground">
          <b className="text-foreground">
            {connector.issueCount.toLocaleString()} records
          </b>{" "}
          or settings need review. Unresolved customers remain inactive. Review
          the details before switching.
        </p>
      )}
      {blocked && (
        <p className="text-sm">
          Resolve the program terms above before switching.
        </p>
      )}
      {connector.fingerprint && (
        <ConnectorSwitch
          key={connector.fingerprint}
          workspaceId={workspaceId}
          connectorId={connector.id}
          fingerprint={connector.fingerprint}
          blocked={blocked}
        />
      )}
      <p className="text-sm text-muted-foreground">
        Existing Stripe subscriptions keep their billing schedule. Original
        links and tracking still need verification.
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
