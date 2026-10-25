"use client";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { Button } from "@/components/ui/button";
import { useConnectorActions } from "./connector-queries";

export function ConnectorSwitch({
  workspaceId,
  connectorId,
  fingerprint,
}: {
  workspaceId: string;
  connectorId: string;
  fingerprint: string;
}) {
  const { switchSource } = useConnectorActions(workspaceId, connectorId);
  return (
    <div className="space-y-3">
      <FormError error={switchSource.error} />
      <Button
        type="button"
        size="lg"
        className="h-11 px-5 text-base"
        disabled={switchSource.isPending}
        onClick={() => {
          void submitWith(switchSource, fingerprint);
        }}
      >
        {switchSource.isPending ? "Switching…" : "Switch to Day 1 Partner"}
      </Button>
    </div>
  );
}
