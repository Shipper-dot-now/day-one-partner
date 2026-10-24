"use client";
import { usePrograms } from "@/components/program/queries";
import { QueryReadError } from "@/components/query-read-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanManage } from "@/components/workspace/queries";
import { BackgroundImports } from "./background-imports";
import { ConnectorList } from "./connector-list";
import { ImportedCustomers } from "./customers";
import { MigrationHistory } from "./history";
import { MigrationForm } from "./migration-form";
import { SwitchFlow } from "./switch/switch-flow";
export function MigrationPanel({ workspaceId }: { workspaceId: string }) {
  const programs = usePrograms(workspaceId);
  const canManage = useCanManage(workspaceId);
  if (!canManage)
    return <p>Only workspace owners and admins can import records.</p>;
  if (programs.isError)
    return (
      <QueryReadError
        subject="programs"
        retry={() => {
          void programs.refetch();
        }}
      />
    );
  if (programs.isPending) return <Skeleton className="h-80" />;
  return (
    <div className="space-y-6">
      <SwitchFlow
        key={workspaceId}
        workspaceId={workspaceId}
        programs={programs.data}
      />
      <details className="rounded-xl border p-5">
        <summary className="cursor-pointer text-sm font-medium">
          No API access? Upload exports
        </summary>
        <div className="mt-6 space-y-6">
          {programs.data.length ? (
            <MigrationForm
              key={workspaceId}
              workspaceId={workspaceId}
              programs={programs.data}
            />
          ) : (
            <p className="text-sm">
              Create a destination program before uploading exports.
            </p>
          )}
          <BackgroundImports
            workspaceId={workspaceId}
            programs={programs.data}
          />
        </div>
      </details>
      <details className="rounded-xl border p-5">
        <summary className="cursor-pointer text-sm font-medium">
          Import details, customer review and history
        </summary>
        <div className="mt-6 space-y-6">
          <ConnectorList workspaceId={workspaceId} programs={programs.data} />
          <ImportedCustomers workspaceId={workspaceId} />
          <MigrationHistory workspaceId={workspaceId} />
        </div>
      </details>
    </div>
  );
}
