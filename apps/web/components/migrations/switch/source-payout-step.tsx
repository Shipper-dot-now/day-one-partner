"use client";
import type { Schemas } from "@dop/api-client";
import { useState } from "react";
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
  // Checked in the click handler so the box never flickers back while saving.
  const [requested, setRequested] = useState(false);
  const payoutsOff = Boolean(connector.sourceStoppedAt);
  const checked = payoutsOff || (requested && !confirmation.isError);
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
            checked={checked}
            disabled={checked}
            onChange={(event) => {
              if (!event.target.checked) return;
              setRequested(true);
              confirmation.mutate();
            }}
          />
          Done, payouts are off
        </label>
      </div>
    </Step>
  );
}
