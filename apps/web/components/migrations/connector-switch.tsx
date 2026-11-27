"use client";
import { useId, useState } from "react";
import { FormError } from "@/components/form/form-parts";
import { submitWith } from "@/components/form/submit";
import { Button } from "@/components/ui/button";
import { useConnectorActions } from "./connector-queries";

function label(update: boolean, pending: boolean) {
  if (update) return pending ? "Applying…" : "Apply this update";
  return pending ? "Switching…" : "Switch to Day One Partner";
}

export function ConnectorSwitch({
  workspaceId,
  connectorId,
  fingerprint,
  update = false,
}: {
  workspaceId: string;
  connectorId: string;
  fingerprint: string;
  /** Applying a later read of the source, after the switch itself. */
  update?: boolean;
}) {
  const { switchSource } = useConnectorActions(workspaceId, connectorId);
  const [commissionEmails, setCommissionEmails] = useState(true);
  const emailsId = useId();
  return (
    <div className="space-y-3">
      <FormError error={switchSource.error} />
      {!update && (
        <div className="flex items-start gap-3">
          <input
            id={emailsId}
            type="checkbox"
            className="mt-1 size-4 shrink-0 accent-primary"
            checked={commissionEmails}
            onChange={(event) => setCommissionEmails(event.target.checked)}
          />
          <label htmlFor={emailsId} className="space-y-0.5 text-sm">
            <span className="block font-medium">
              Email affiliates when they earn
            </span>
            <span className="block text-muted-foreground">
              Untick to try the import out without your affiliates hearing from
              us. Turn emails on later in each program&apos;s settings.
            </span>
          </label>
        </div>
      )}
      <Button
        type="button"
        size="lg"
        className="h-11 px-5 text-base"
        disabled={switchSource.isPending}
        onClick={() => {
          void submitWith(switchSource, { fingerprint, commissionEmails });
        }}
      >
        {label(update, switchSource.isPending)}
      </Button>
    </div>
  );
}
