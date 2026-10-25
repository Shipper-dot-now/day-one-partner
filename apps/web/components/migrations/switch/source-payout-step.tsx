"use client";
import type { Schemas } from "@dop/api-client";
import { FormError } from "@/components/form/form-parts";
import { buttonVariants } from "@/components/ui/button";
import { useConnectorSourceStopped } from "../connector-queries";
import { sources } from "./sources";
import { Step } from "./switch-step";

export function SourcePayoutStep({
  workspaceId,
  connector,
}: {
  workspaceId: string;
  connector: Schemas["MigrationConnectorStatus"];
}) {
  const info = sources[connector.source];
  const confirmation = useConnectorSourceStopped(workspaceId, connector.id);
  const payoutsOff = Boolean(connector.sourceStoppedAt);
  return (
    <Step n={2} done={payoutsOff} title={`Turn off payouts in ${info.name}`}>
      We hold payouts here until you confirm commission processing and payouts
      are off in {info.name}. Existing Stripe subscriptions keep billing
      normally.
      <FormError error={confirmation.error} />
      <div className="mt-2.5 flex flex-wrap items-center gap-3">
        <a
          className={buttonVariants({ variant: "outline" })}
          href={info.settingsUrl}
          target="_blank"
          rel="noreferrer"
        >
          Open {info.name} ↗
        </a>
        <label className="inline-flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            checked={payoutsOff || confirmation.isPending}
            disabled={payoutsOff || confirmation.isPending}
            onChange={(event) => {
              if (event.target.checked) confirmation.mutate();
            }}
          />
          Done, payouts are off
        </label>
      </div>
    </Step>
  );
}
