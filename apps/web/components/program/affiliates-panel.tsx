"use client";

import type { Schemas } from "@dop/api-client";
import Link from "next/link";
import { CodeBlock } from "@/components/code-block";
import { QueryReadError } from "@/components/query-read-error";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { describeCommission } from "@/lib/commission";
import { AffiliateList } from "./affiliate-list";
import { ProgramPicker, useSelectedProgram } from "./program-picker";

function SignupLink({ program }: { program: Schemas["Program"] }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>Invite affiliates</CardTitle>
        <CardDescription>
          Share your sign-up page. Affiliates earn{" "}
          {describeCommission(program.commission).toLowerCase()}.
          {program.approval === "manual"
            ? " You approve each one below."
            : " Everyone who applies is approved automatically."}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <CodeBlock code={program.signupUrl} />
      </CardContent>
    </Card>
  );
}

/** The workspace's affiliates, or a nudge to set up the program first. */
export function AffiliatesPanel({ workspaceId }: { workspaceId: string }) {
  const {
    data: programs,
    program,
    select,
    isPending,
    isError,
    refetch,
  } = useSelectedProgram(workspaceId);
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
  if (isPending || !programs) return <Skeleton className="h-64 w-full" />;

  if (!program) {
    return (
      <Card>
        <CardHeader>
          <CardTitle>Set up your program first</CardTitle>
          <CardDescription>
            Decide what affiliates earn, then share your sign-up page.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            nativeButton={false}
            render={<Link href={`/workspaces/${workspaceId}/program`} />}
          >
            Set up program
          </Button>
        </CardContent>
      </Card>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <ProgramPicker programs={programs} program={program} select={select} />
      <SignupLink program={program} />
      <AffiliateList
        key={program.id}
        workspaceId={workspaceId}
        program={program}
      />
    </div>
  );
}
