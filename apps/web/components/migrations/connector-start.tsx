"use client";
import { ConnectorForm } from "./connector-form";
import { useConnectors } from "./connector-queries";
export function ConnectorStart({ workspaceId }: { workspaceId: string }) {
  const query = useConnectors(workspaceId, false);
  if (!query.data?.connectors.length)
    return <ConnectorForm workspaceId={workspaceId} />;
  return (
    <details className="rounded-xl border p-5">
      <summary className="cursor-pointer text-sm font-medium">
        Connect another platform
      </summary>
      <div className="mt-5">
        <ConnectorForm workspaceId={workspaceId} />
      </div>
    </details>
  );
}
