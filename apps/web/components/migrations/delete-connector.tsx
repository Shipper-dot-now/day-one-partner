"use client";
import type { Schemas } from "@dop/api-client";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form/form-parts";
import { useConnectorActions } from "./connector-queries";
import { sources } from "./switch/sources";

/**
 * Deletes an import and everything it read, after asking. Only offered
 * before the switch, while nothing has been imported.
 */
export function DeleteConnector({
  workspaceId,
  connector,
}: {
  workspaceId: string;
  connector: Schemas["MigrationConnectorStatus"];
}) {
  const { remove } = useConnectorActions(workspaceId, connector.id);
  if (connector.cutoverAt) return null;
  const source = sources[connector.source].name;
  return (
    <div className="space-y-2">
      <ConfirmAction
        label="Delete import"
        title="Delete this import?"
        description={`Everything read from ${source}, and any answers you confirmed, is deleted here, as if you had never connected it. Nothing changes in ${source}, and nothing has been imported yet. To import again, connect ${source} again.`}
        confirmLabel="Delete import"
        pending={remove.isPending}
        variant="ghost"
        onConfirm={(close) => remove.mutate(undefined, { onSettled: close })}
      />
      <FormError error={remove.error} />
    </div>
  );
}
