"use client";

import type { Schemas } from "@dop/api-client";
import { PostsPanel } from "@/components/promo/posts-panel";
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
  const posts = program && (
    <PostsPanel
      workspaceId={workspaceId}
      programId={program.id}
      websiteUrl={program.websiteUrl}
      canManage={canManage}
    />
  );
  if (canManage) {
    return (
      <div className="flex flex-col gap-6">
        <ProgramForm workspaceId={workspaceId} program={program} />
        {posts}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <ProgramSummary program={program} />
      {posts}
    </div>
  );
}

function ProgramSummary({
  program,
}: {
  program: Schemas["Program"] | undefined;
}) {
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
