"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { toast } from "sonner";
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
import { useCanManage } from "@/components/workspace/queries";
import { api } from "@/lib/api";
import { describeCommission } from "@/lib/commission";
import { AffiliateRow } from "./affiliate-row";
import { programKeys, useAffiliates, usePrograms } from "./queries";

type Decision = "approve" | "reject" | "suspend";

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

function AffiliateList({
  workspaceId,
  program,
}: {
  workspaceId: string;
  program: Schemas["Program"];
}) {
  const {
    data: affiliates,
    isPending,
    isError,
    refetch,
  } = useAffiliates(workspaceId, program.id);
  const canManage = useCanManage(workspaceId);
  const queryClient = useQueryClient();
  const decide = useMutation({
    mutationFn: ({ id, decision }: { id: string; decision: Decision }) =>
      dataOrThrow(
        api.POST(
          "/v1/workspaces/{workspaceId}/affiliates/{affiliateId}/decision",
          {
            params: { path: { workspaceId, affiliateId: id } },
            body: { decision },
          },
        ),
      ),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: programKeys.affiliates(program.id),
      }),
    onError: () => toast.error("Couldn't update the affiliate. Try again."),
  });

  if (isError && !affiliates) {
    return (
      <QueryReadError
        subject="affiliates"
        retry={() => {
          void refetch();
        }}
      />
    );
  }
  if (isPending || !affiliates) return <Skeleton className="h-48 w-full" />;
  const waiting = affiliates.filter((a) => a.status === "pending").length;

  return (
    <Card>
      <CardHeader>
        <CardTitle>Affiliates</CardTitle>
        <CardDescription>
          {affiliates.length === 0
            ? "No one has applied yet."
            : `${affiliates.length} in total${waiting > 0 ? `, ${waiting} waiting for review` : ""}.`}
        </CardDescription>
      </CardHeader>
      {affiliates.length > 0 && (
        <CardContent>
          <ul className="divide-y">
            {affiliates.map((affiliate) => (
              <AffiliateRow
                key={affiliate.id}
                affiliate={affiliate}
                workspaceId={workspaceId}
                canManage={canManage}
                busy={decide.isPending}
                onDecide={(decision) =>
                  decide.mutate({ id: affiliate.id, decision })
                }
              />
            ))}
          </ul>
        </CardContent>
      )}
    </Card>
  );
}

/** The workspace's affiliates, or a nudge to set up the program first. */
export function AffiliatesPanel({ workspaceId }: { workspaceId: string }) {
  const {
    data: programs,
    isPending,
    isError,
    refetch,
  } = usePrograms(workspaceId);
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

  const [program] = programs;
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
      <SignupLink program={program} />
      <AffiliateList workspaceId={workspaceId} program={program} />
    </div>
  );
}
