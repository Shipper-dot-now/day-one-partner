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
import { ProgramPicker, useSelectedProgram } from "./program-picker";

/** Owners and admins edit the program; members see what it offers. */
export function ProgramSettings({ workspaceId }: { workspaceId: string }) {
  const {
    data: programs,
    program,
    select,
    isPending,
    isError,
    refetch,
  } = useSelectedProgram(workspaceId);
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

  const picker = (
    <ProgramPicker programs={programs} program={program} select={select} />
  );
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
        {picker}
        <ProgramForm
          key={program?.id ?? "new"}
          workspaceId={workspaceId}
          program={program}
        />
        {posts}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {picker}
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
