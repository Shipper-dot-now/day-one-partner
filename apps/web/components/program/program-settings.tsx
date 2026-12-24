"use client";

import type { Schemas } from "@dop/api-client";
import { Plus } from "lucide-react";
import { useState } from "react";
import { FilesPanel } from "@/components/files/files-panel";
import { PostsPanel } from "@/components/promo/posts-panel";
import { QueryReadError } from "@/components/query-read-error";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanManage } from "@/components/workspace/queries";
import { describeCommission, describeTiers } from "@/lib/commission";
import { ProgramForm } from "./program-form";
import { ProgramPicker, useSelectedProgram } from "./program-picker";

/**
 * Owners and admins edit the program, or add another; members see what it
 * offers.
 */
export function ProgramSettings({ workspaceId }: { workspaceId: string }) {
  const [adding, setAdding] = useState(false);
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
  const sharing = program && (
    <>
      <PostsPanel
        workspaceId={workspaceId}
        programId={program.id}
        websiteUrl={program.websiteUrl}
        canManage={canManage}
      />
      <FilesPanel
        workspaceId={workspaceId}
        programId={program.id}
        canManage={canManage}
      />
    </>
  );
  if (canManage && adding) {
    return (
      <div className="flex flex-col gap-6">
        <h2 className="font-semibold text-lg">New program</h2>
        <ProgramForm
          key="new"
          workspaceId={workspaceId}
          onSaved={(created) => {
            setAdding(false);
            select(created.id);
          }}
          onCancel={() => setAdding(false)}
        />
      </div>
    );
  }
  if (canManage) {
    return (
      <div className="flex flex-col gap-6">
        {program && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            {picker}
            <Button
              variant="outline"
              size="sm"
              className="ml-auto"
              onClick={() => setAdding(true)}
            >
              <Plus />
              Add program
            </Button>
          </div>
        )}
        <ProgramForm
          key={program?.id ?? "new"}
          workspaceId={workspaceId}
          program={program}
        />
        {sharing}
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      {picker}
      <ProgramSummary program={program} />
      {sharing}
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
          {program?.commissionTiers &&
            ` ${describeTiers(program.commissionTiers)}.`}
        </CardDescription>
      </CardHeader>
    </Card>
  );
}
