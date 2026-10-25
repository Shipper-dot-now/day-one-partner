"use client";
import Link from "next/link";
import { useSearchParams } from "next/navigation";
import { usePrograms } from "@/components/program/queries";
import { QueryReadError } from "@/components/query-read-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
  useCanManage,
  useLivemode,
  useWorkspace,
} from "@/components/workspace/queries";
import { BackgroundImports } from "./background-imports";
import { MigrationHistory } from "./history";
import { MigrationForm } from "./migration-form";
import { type MigrationValues, sourceOptions } from "./values";

/** The tool picked during onboarding (`?source=`), if it's one we import. */
function useChosenSource(): MigrationValues["source"] | undefined {
  const chosen = useSearchParams().get("source");
  return sourceOptions.find((option) => option.value === chosen)?.value;
}

function NoProgram({ workspaceId }: { workspaceId: string }) {
  return (
    <div className="space-y-3">
      <p>
        Imported promoters join a program, so create yours first. It takes a
        minute, and you can change everything later.
      </p>
      <Button
        nativeButton={false}
        render={<Link href={`/workspaces/${workspaceId}/program`} />}
      >
        Create your program
      </Button>
    </div>
  );
}

export function MigrationPanel({ workspaceId }: { workspaceId: string }) {
  const programs = usePrograms(workspaceId);
  const workspace = useWorkspace(workspaceId);
  const canManage = useCanManage(workspaceId);
  const livemode = useLivemode(workspaceId);
  const source = useChosenSource();
  // Roles come with the workspace: don't turn owners away while it loads.
  if (workspace.isPending || programs.isPending)
    return <Skeleton className="h-80" />;
  if (workspace.isError || programs.isError)
    return (
      <QueryReadError
        subject="this workspace"
        retry={() => {
          void workspace.refetch();
          void programs.refetch();
        }}
      />
    );
  if (!canManage)
    return <p>Only workspace owners and admins can import records.</p>;
  if (!programs.data.length) return <NoProgram workspaceId={workspaceId} />;
  return (
    <>
      <MigrationForm
        key={workspaceId}
        workspaceId={workspaceId}
        programs={programs.data}
        source={source}
        livemode={livemode === true}
      />
      <BackgroundImports workspaceId={workspaceId} programs={programs.data} />
      <MigrationHistory workspaceId={workspaceId} />
    </>
  );
}
