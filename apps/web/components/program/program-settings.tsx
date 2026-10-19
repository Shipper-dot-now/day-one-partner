"use client";

import { QueryReadError } from "@/components/query-read-error";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanManage } from "@/components/workspace/queries";
import { describeCommission } from "@/lib/commission";
import { ProgramForm } from "./program-form";
import { usePrograms } from "./queries";

/** Owners and admins edit the program; members see what it offers. */
export function ProgramSettings({ workspaceId }: { workspaceId: string }) {
  const {
    data: programs,
    isPending,
    isError,
    refetch,
  } = usePrograms(workspaceId);
  const canManage = useCanManage(workspaceId);
  if (isError && !programs) {
    return (
      <QueryReadError
        subject="the program"
        retry={() => {
          void refetch();
        }}
      />
    );
  }
  if (isPending || !programs) return <Skeleton className="h-96 w-full" />;

  const [program] = programs;
  if (canManage) {
    return <ProgramForm workspaceId={workspaceId} program={program} />;
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle>{program?.name ?? "No program yet"}</CardTitle>
        <CardDescription>
          {program
            ? `Affiliates earn ${describeCommission(program.commission).toLowerCase()}.`
            : "An owner or admin can set up the affiliate program."}
        </CardDescription>
      </CardHeader>
    </Card>
  );
}
