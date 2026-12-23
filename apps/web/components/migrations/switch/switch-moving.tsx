import type { Schemas } from "@dop/api-client";
import { cn } from "cn";
import { SELF_HOSTED } from "@/lib/self-hosted";
import { ImportProgress } from "../import-progress";
import { monthlySaving, ourMonthlyPrice, sources, usdFrom } from "./sources";
import { SwitchEvidence } from "./switch-evidence";

type Connector = Schemas["MigrationConnectorStatus"];
const phases = [
  ["discover", "Refreshing source records"],
  ["reconcile", "Reconciling source evidence"],
  ["prepare", "Checking the approved summary"],
  ["programs", "Importing programs"],
  ["affiliates", "Importing affiliates and links"],
  ["codes", "Assigning discount codes"],
  ["customers", "Preserving customer records"],
  ["balances", "Importing verified balances"],
  ["billing", "Matching billing records"],
  ["activate", "Verifying customer activation"],
  ["finish", "Preparing the result"],
] as const;

const freePrice = SELF_HOSTED
  ? "$0 here: it runs on your own server."
  : "$0 here until you pass $10k MRR.";

export function SwitchMoving({
  connector,
  overLimit,
}: {
  connector: Connector;
  overLimit: boolean;
}) {
  const info = sources[connector.source];
  const current = phases.findIndex(([phase]) => phase === connector.phase);
  const step = connector.progress?.step;
  return (
    <section className="space-y-5" aria-labelledby="switch-moving-title">
      <div>
        <h2
          id="switch-moving-title"
          className="text-2xl font-semibold tracking-tight"
        >
          Moving you over
        </h2>
        <p className="mt-1 text-muted-foreground">
          You can close this tab. Work continues in the background, and
          workspace owners and admins receive an email when processing finishes.
        </p>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-[minmax(0,1.2fr)_minmax(0,0.8fr)]">
        <div
          className="space-y-3 rounded-xl border bg-card p-5"
          role="status"
          aria-live="polite"
        >
          {connector.progress && (
            <ImportProgress progress={connector.progress} />
          )}
          <ul className="divide-y">
            {phases.map(([phase, label], index) => (
              <li
                key={phase}
                className="flex items-center gap-3 py-3"
                aria-current={index === current ? "step" : undefined}
              >
                <i
                  aria-hidden="true"
                  className={cn(
                    "size-4 shrink-0 rounded-full border-2",
                    index < current && "border-primary bg-primary",
                    index === current &&
                      "border-primary border-r-transparent motion-safe:animate-spin",
                  )}
                />
                <span>{label}</span>
                {index === current && step && step.total > 0 && (
                  <span className="ml-auto text-sm text-muted-foreground tabular-nums">
                    {step.done.toLocaleString()} of{" "}
                    {step.total.toLocaleString()}
                  </span>
                )}
              </li>
            ))}
          </ul>
          <SwitchEvidence connector={connector} />
        </div>
        <div className="space-y-1.5 rounded-xl bg-[color-mix(in_oklch,var(--sun),var(--card)_80%)] p-5">
          <p className="text-sm text-muted-foreground">
            Estimated annual savings
          </p>
          <div className="font-serif text-5xl tabular-nums tracking-tight">
            {usdFrom(monthlySaving(connector.source, overLimit) * 12)}
          </div>
          <p className="text-sm text-muted-foreground">
            Based on {info.name}&apos;s {usdFrom(info.monthlyFrom)}/mo list
            price and{" "}
            {overLimit
              ? `$${ourMonthlyPrice}/mo here. Our price may change.`
              : freePrice}
          </p>
        </div>
      </div>
    </section>
  );
}
