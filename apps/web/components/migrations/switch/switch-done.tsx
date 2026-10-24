"use client";
import type { Schemas } from "@dop/api-client";
import Link from "next/link";
import { useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  monthlySaving,
  ourMonthlyPrice,
  sources,
  usd,
  usdFrom,
} from "./sources";
import { SwitchEvidence } from "./switch-evidence";

type Connector = Schemas["MigrationConnectorStatus"];

export function SwitchDone({
  workspaceId,
  connector,
  overLimit,
}: {
  workspaceId: string;
  connector: Connector;
  overLimit: boolean;
}) {
  const info = sources[connector.source];
  const year = monthlySaving(connector.source, overLimit) * 12;
  const share = `Imported ${connector.counts.importedCustomers.toLocaleString()} customer records from ${info.name} into Day 1 Partner. Reviewing the switch and tracking setup.`;
  return (
    <section className="space-y-5" aria-labelledby="switch-done-title">
      <div>
        <h2
          id="switch-done-title"
          className="text-2xl font-semibold tracking-tight"
        >
          {connector.status === "attention"
            ? "Import needs attention"
            : "Import processing finished"}
        </h2>
        <p className="mt-1 text-muted-foreground">
          Review the result and verify tracking before retiring your old
          integration. Workspace owners and admins receive a completion email.
        </p>
      </div>
      <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)]">
        <div className="space-y-4 rounded-xl border bg-card p-6 shadow-sm">
          <span className="font-mono text-[11px] uppercase tracking-wider text-muted-foreground">
            Day 1 Partner · import receipt
          </span>
          <p className="font-serif text-3xl leading-tight tracking-tight">
            Estimated savings:{" "}
            <span className="text-primary">{usdFrom(year)}</span> a year.
          </p>
          <dl className="text-sm tabular-nums [&>div]:flex [&>div]:justify-between [&>div]:gap-3 [&>div]:border-b [&>div]:border-dashed [&>div]:py-2 [&_dt]:text-muted-foreground">
            <div>
              <dt>{info.name}, monthly list price × 12</dt>
              <dd>{usdFrom(info.monthlyFrom * 12)}</dd>
            </div>
            <div>
              <dt>Day 1 Partner estimate</dt>
              <dd>
                {overLimit ? usd(ourMonthlyPrice * 12) : "$0 below $10k/mo"}
              </dd>
            </div>
            <div>
              <dt>Source records found</dt>
              <dd>
                {connector.counts.promoters.toLocaleString()} affiliates ·{" "}
                {connector.counts.customers.toLocaleString()} referrals
              </dd>
            </div>
          </dl>
          <SwitchEvidence connector={connector} />
          <p className="text-xs text-muted-foreground">
            Comparison uses monthly list pricing, not your current bill. Plan,
            discounts, taxes and usage can change savings. Our paid price may
            change.
          </p>
          <a
            className={buttonVariants({ size: "lg" })}
            href={`https://x.com/intent/post?text=${encodeURIComponent(share)}`}
            target="_blank"
            rel="noreferrer"
          >
            Share import receipt
          </a>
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
  const instructions = `Finish tracking for Day One Partner workspace ${workspaceId} using its existing import. Read the day-one-partner-setup skill or call get_setup_guide on the MCP server. Check the current setup, install tracking and the Stripe checkout handoff in my app, then verify an original affiliate link and a referred Stripe test payment. Keep existing customer subscriptions billing normally and report anything that still needs manual review.`;
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  async function copy() {
    try {
      await navigator.clipboard.writeText(instructions);
      setCopied(true);
      setFailed(false);
    } catch {
      setFailed(true);
    }
  }
  return (
    <ol className="space-y-3">
      <li className="space-y-3 rounded-xl border bg-card p-4">
        <h3 className="font-semibold">1. Set up and verify tracking</h3>
        <p className="text-sm text-muted-foreground">
          Tracking has not been verified. Replace the old script and checkout
          handoff, then test an original affiliate link and a referred Stripe
          payment.
        </p>
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            onClick={() => {
              void copy();
            }}
          >
            Copy tracking instructions for my agent
          </Button>
          <Link
            className={buttonVariants({ variant: "outline" })}
            href={`/workspaces/${workspaceId}/tracking`}
          >
            Open Tracking
          </Link>
        </div>
        <p role="status" className="text-sm">
          {copied
            ? "Instructions copied. Verify the result after installation."
            : null}
        </p>
        {failed && (
          <textarea
            aria-label="Tracking instructions"
            readOnly
            value={instructions}
            className="min-h-32 w-full rounded-lg border p-3 text-sm"
          />
        )}
      </li>
      <li className="space-y-3 rounded-xl border bg-card p-4">
        <h3 className="font-semibold">
          2. Keep source commissions and payouts stopped
        </h3>
        <p className="text-sm text-muted-foreground">
          You confirmed this before cutover. Keep {info.name} commission
          processing and payouts off while reviewing the import. Existing Stripe
          subscriptions keep billing normally.
        </p>
        <a
          className={buttonVariants({ variant: "outline" })}
          href={info.settingsUrl}
          target="_blank"
          rel="noreferrer"
        >
          Open {info.name} settings
        </a>
        {connector.issueCount > 0 && (
          <p className="text-sm">
            {connector.issueCount.toLocaleString()} records or settings still
            need review. Open Import details below for recovery and customer
            review.
          </p>
        )}
      </li>
    </ol>
  );
}
