"use client";

import { toast } from "sonner";
import { ConfirmAction } from "@/components/confirm-action";
import { FormError } from "@/components/form/form-parts";
import { Skeleton } from "@/components/ui/skeleton";
import {
  type AgentConnection,
  useAgentConnections,
  useDisconnectAgent,
} from "./connection-queries";

const dateFormat = new Intl.DateTimeFormat(undefined, { dateStyle: "medium" });

function ConnectionRow({
  connection,
  workspaceId,
}: {
  connection: AgentConnection;
  workspaceId: string;
}) {
  const disconnect = useDisconnectAgent(workspaceId);
  const name = connection.name ?? "Unnamed agent";
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-3">
      <div className="min-w-0">
        <p className="font-medium">
          {name}
          {connection.redirectHost && (
            <span className="font-normal text-muted-foreground">
              {" "}
              · {connection.redirectHost}
            </span>
          )}
        </p>
        <p className="text-sm text-muted-foreground">
          Connected by {connection.user.name}{" "}
          {dateFormat.format(new Date(connection.connectedAt))} · last active{" "}
          {dateFormat.format(new Date(connection.lastActiveAt))}
        </p>
      </div>
      <ConfirmAction
        label="Disconnect"
        title={`Disconnect "${name}"?`}
        description="It loses access to this workspace at once. Connecting it again means signing in and approving it again."
        confirmLabel="Disconnect agent"
        pending={disconnect.isPending}
        onConfirm={(close) =>
          disconnect.mutate(connection.id, {
            onSuccess: close,
            onError: () =>
              toast.error("Couldn't disconnect the agent. Try again."),
          })
        }
      />
    </li>
  );
}

/** Agents connected by signing in, each with a disconnect. */
export function AgentConnectionList({ workspaceId }: { workspaceId: string }) {
  const connections = useAgentConnections(workspaceId);
  if (connections.error) return <FormError error={connections.error} />;
  if (!connections.data) return <Skeleton className="h-16 w-full" />;
  if (connections.data.length === 0) {
    return (
      <p className="text-sm text-muted-foreground">No connected agents.</p>
    );
  }
  return (
    <ul className="divide-y">
      {connections.data.map((connection) => (
        <ConnectionRow
          key={connection.id}
          connection={connection}
          workspaceId={workspaceId}
        />
      ))}
    </ul>
  );
}
