"use client";
import { usePrograms } from "@/components/program/queries";
import { QueryReadError } from "@/components/query-read-error";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanManage } from "@/components/workspace/queries";
import { BackgroundImports } from "./background-imports";
import { ImportedCustomers } from "./customers";
import { MigrationHistory } from "./history";
import { MigrationForm } from "./migration-form";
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
  if (!programs.data.length)
    return <p>Create an affiliate program before importing records.</p>;
  return (
    <>
      <MigrationForm
        key={workspaceId}
        workspaceId={workspaceId}
        programs={programs.data}
      />
      <BackgroundImports workspaceId={workspaceId} programs={programs.data} />
      <ImportedCustomers workspaceId={workspaceId} />
      <MigrationHistory workspaceId={workspaceId} />
    </>
  );
}
