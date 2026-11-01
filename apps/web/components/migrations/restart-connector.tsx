"use client";
import type { Schemas } from "@dop/api-client";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form/form-parts";
import { useConnectorActions } from "./connector-queries";
import { sources } from "./switch/sources";

/**
 * Starts an import over, after asking: it reads the source account again
 * from the beginning. Only offered before the switch, while nothing has
 * been imported.
 */
export function RestartConnector({
  workspaceId,
  connector,
}: {
  workspaceId: string;
  connector: Schemas["MigrationConnectorStatus"];
}) {
  const { restart } = useConnectorActions(workspaceId, connector.id);
  if (connector.cutoverAt) return null;
  const source = sources[connector.source].name;
  return (
    <div className="space-y-2">
      <ConfirmAction
        label="Start over"
        title="Start this import over?"
        description={`Everything read from ${source} so far is forgotten, including any answers you confirmed, and the account is read again from the beginning. Nothing changes in ${source}, and nothing has been imported yet.`}
        confirmLabel="Start over"
        pending={restart.isPending}
        variant="ghost"
        onConfirm={(close) => restart.mutate(undefined, { onSettled: close })}
      />
      <FormError error={restart.error} />
    </div>
  );
}
