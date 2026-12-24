"use client";
import type { Schemas } from "@dop/api-client";
import { useBilling } from "@/components/billing/queries";
import { FormError } from "@/components/form/form-parts";
import { QueryReadError } from "@/components/query-read-error";
import { Skeleton } from "@/components/ui/skeleton";
import { SELF_HOSTED } from "@/lib/self-hosted";
import { useConnectorCompletion, useConnectors } from "../connector-queries";
import { SwitchDone } from "./switch-done";
import { SwitchMoving } from "./switch-moving";
import { SwitchScan } from "./switch-scan";
import { SwitchStart } from "./switch-start";

type Connector = Schemas["MigrationConnectorStatus"];

/**
 * The whole switch as one screen that follows the newest import:
 * start → find (discovering, ready) → moving (switching) → done.
 * Failed or cancelled imports go back to the start; their retry controls
 * stay under "Import details" in the panel.
 */
export function SwitchFlow({ workspaceId }: { workspaceId: string }) {
  const query = useConnectors(workspaceId, false, true);
  const billing = useBilling(workspaceId);
  useConnectorCompletion(workspaceId, query.data?.connectors);
  if (query.isPending) return <Skeleton className="h-96" />;
  if (query.isError)
    return (
      <QueryReadError
        subject="connected imports"
        retry={() => {
          void query.refetch();
        }}
      />
    );
  const overLimit = !SELF_HOSTED && (billing.data?.overLimit ?? true);
  const current = newest(query.data?.connectors ?? []);
  if (!current) return <SwitchStart workspaceId={workspaceId} />;
  // A switched import whose later read stopped: its data is in, so it keeps
  // the finish screen, where the source can be read again with the right key.
  if (current.status === "failed" && current.cutoverAt)
    return (
      <div className="space-y-4">
        <FormError error={current.error} />
        <SwitchDone
          workspaceId={workspaceId}
          connector={current}
          overLimit={overLimit}
        />
      </div>
    );
  if (["failed", "cancelled"].includes(current.status))
    return (
      <div className="space-y-4">
        <p role="status" className="text-sm">
          Your previous import is {current.status}. Open Import details below to
          retry it. Until you switch, you can also start it over or delete it.
        </p>
        <FormError error={current.error} />
        <SwitchStart workspaceId={workspaceId} />
      </div>
    );
  if (current.status === "switching")
    return <SwitchMoving connector={current} overLimit={overLimit} />;
  if (["completed", "attention"].includes(current.status))
    return (
      <SwitchDone
        workspaceId={workspaceId}
        connector={current}
        overLimit={overLimit}
      />
    );
  return (
    <SwitchScan
      workspaceId={workspaceId}
      connector={current}
      overLimit={overLimit}
    />
  );
}

function newest(connectors: Connector[]) {
  return connectors.toSorted((a, b) =>
    b.createdAt.localeCompare(a.createdAt),
  )[0];
}
