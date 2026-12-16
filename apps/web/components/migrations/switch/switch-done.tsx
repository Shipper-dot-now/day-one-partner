"use client";
import type { Schemas } from "@dop/api-client";
import { useEffect, useState } from "react";
import { usePrograms } from "@/components/program/queries";
import { Button } from "@/components/ui/button";
import { BalanceUpdate, canUpdateBalances } from "../balance-update";
import { ConnectorPrograms } from "../connector-programs";
import { canConfirmProgramTerms } from "../connector-state";
import { HandoffReadiness, useHandoffCheck } from "./handoff-readiness";
import { SwitchReceipt } from "./receipt";
import { RefreshSource } from "./refresh-source";
import { SourcePayoutStep } from "./source-payout-step";
import { monthlySaving, sources } from "./sources";
import { SwitchEvidence } from "./switch-evidence";
import { Step } from "./switch-step";
import { TellAffiliatesStep } from "./tell-affiliates-step";

type Connector = Schemas["MigrationConnectorStatus"];

/** Step 4: a receipt made to be shared, then the two jobs left. */
export function SwitchDone({
  workspaceId,
  connector,
  overLimit,
}: {
  workspaceId: string;
  connector: Connector;
  overLimit: boolean;
}) {
  const year = monthlySaving(connector.source, overLimit) * 12;
  const programs = usePrograms(workspaceId);
  return (
    <section className="space-y-5" aria-labelledby="switch-done-title">
      <div>
        <h2
          id="switch-done-title"
          className="text-2xl font-semibold tracking-tight"
        >
          {connector.status !== "completed"
            ? "Import needs attention"
            : "You're on Day One Partner"}
        </h2>
        <p className="mt-1 text-muted-foreground">
          {connector.status !== "completed"
            ? "Your data is saved. Records that need more evidence stay paused."
            : "Your import is ready. Two things left to finish the switch."}
        </p>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <div className="space-y-4">
          <SwitchReceipt
            connector={connector}
            overLimit={overLimit}
            year={year}
          />
          <SwitchEvidence connector={connector} />
          {canConfirmProgramTerms(connector) && programs.data && (
            <ConnectorPrograms
              workspaceId={workspaceId}
              connector={connector}
              programs={programs.data}
            />
          )}
          {canUpdateBalances(connector) && (
            <BalanceUpdate
              workspaceId={workspaceId}
              connectorId={connector.id}
            />
          )}
          {connector.cutoverAt && !connector.sourceStoppedAt && (
            <RefreshSource workspaceId={workspaceId} connector={connector} />
          )}
        </div>
        <LastSteps workspaceId={workspaceId} connector={connector} />
      </div>
    </section>
  );
}

function LastSteps({
  workspaceId,
  connector,
}: {
  workspaceId: string;
  connector: Connector;
}) {
  const info = sources[connector.source];
  const handoff = useHandoffCheck(workspaceId);
  const [origin, setOrigin] = useState("https://app.dayonepartner.com");
  useEffect(() => setOrigin(window.location.origin), []);
  const agentInstructions = `Finish tracking for Day One Partner workspace ${workspaceId} using its existing import. Use the Day One Partner MCP server: call get_setup_guide and follow it. Install tracking and the checkout handoff in my app, then verify an original affiliate link and referred Stripe test payment. Keep customer subscriptions billing normally and report unresolved records.`;
  const snippet = `<script src="${origin}/t.js" data-key="${workspaceId}" defer></script>`;
  const [copied, setCopied] = useState<string | null>(null);
  async function copy(text: string, label: string) {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(label);
    } catch {
      setCopied("Copy failed. Select the text in Setup instead.");
    }
  }
  if (
    connector.counts.promoters > 0 &&
    (connector.counts.importedPromoters ?? 0) === 0
  )
    return (
      <div className="space-y-3 rounded-xl border bg-card p-5">
        <h3 className="font-semibold">Finish reviewing your program first</h3>
        <p className="text-sm text-muted-foreground">
          Your source records are saved. Keep {info.name} tracking, commission
          processing and payouts running until your destination program is
          ready. Review the paused records in Import details below.
        </p>
      </div>
    );
  return (
    <ol className="space-y-3">
      <Step
        n={1}
        done={handoff?.status === "pass"}
        title="Swap the tracking script"
      >
        Add the script and checkout handoff, then test an original affiliate
        link.
        <div className="mt-2.5 flex flex-wrap items-center gap-2">
          <Button
            type="button"
            onClick={() => void copy(agentInstructions, "Copied")}
          >
            Let your agent do it
          </Button>
          <Button
            type="button"
            variant="outline"
            onClick={() => void copy(snippet, "Copied")}
          >
            Copy the line
          </Button>
          <span className="text-sm text-primary" role="status">
            {copied}
          </span>
        </div>
        <HandoffReadiness check={handoff} source={info.name} />
      </Step>
      <SourcePayoutStep workspaceId={workspaceId} connector={connector} />
      <TellAffiliatesStep workspaceId={workspaceId} connector={connector} />
      <p className="text-sm text-muted-foreground">
        Verify tracking and any records awaiting review before cancelling your{" "}
        {info.name} plan.
      </p>
    </ol>
  );
}
