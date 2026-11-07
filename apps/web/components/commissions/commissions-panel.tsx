"use client";

import { dataOrThrow } from "@dop/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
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
import { Tabs, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { useCanManage } from "@/components/workspace/queries";
import { api } from "@/lib/api";
import { CommissionRow } from "./commission-row";
import { HeldOpeningBalances } from "./opening-balances";
import { commissionKeys, useCommissions } from "./queries";

function useReview(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: ({
      id,
      decision,
    }: {
      id: string;
      decision: "approve" | "reject";
    }) =>
      dataOrThrow(
        api.POST(
          "/v1/workspaces/{workspaceId}/commissions/{commissionId}/review",
          {
            params: { path: { workspaceId, commissionId: id } },
            body: { decision },
          },
        ),
      ),
    onSuccess: (_, { decision }) =>
      toast.success(
        decision === "approve" ? "Commission approved" : "Commission rejected",
      ),
    onError: () => toast.error("Couldn't review the commission. Try again."),
    onSettled: () =>
      queryClient.invalidateQueries({
        queryKey: commissionKeys.all(workspaceId),
      }),
  });
}

/** Every commission, newest first, with held ones ready to review. */
export function CommissionsPanel({ workspaceId }: { workspaceId: string }) {
  const [view, setView] = useState<"all" | "held">("all");
  const commissions = useCommissions(workspaceId, view === "held");
  const canReview = useCanManage(workspaceId);
  const review = useReview(workspaceId);
  const rows =
    commissions.data?.pages.flatMap((page) => page.commissions) ?? [];

  return (
    <Card>
      <CardHeader className="flex flex-wrap items-center justify-between gap-3">
        <div className="space-y-1">
          <CardTitle>Commissions</CardTitle>
          <CardDescription>
            Earned on referred customers&apos; payments. Refunds and disputes
            reduce them automatically.
          </CardDescription>
        </div>
        <Tabs
          value={view}
          onValueChange={(value) => setView(value === "held" ? "held" : "all")}
        >
          <TabsList>
            <TabsTrigger value="all">All</TabsTrigger>
            <TabsTrigger value="held">Needs review</TabsTrigger>
          </TabsList>
        </Tabs>
      </CardHeader>
      <CardContent>
        {commissions.isPending && <Skeleton className="h-40 w-full" />}
        {commissions.isError && rows.length === 0 && (
          <QueryReadError
            subject="commissions"
            retry={() => void commissions.refetch()}
          />
        )}
        {commissions.isSuccess && rows.length === 0 && (
          <p className="text-muted-foreground text-sm">
            {view === "held"
              ? "No commissions need review."
              : "No commissions yet. They appear when a referred customer pays."}
          </p>
        )}
        {view === "held" && commissions.isSuccess && (
          <HeldOpeningBalances workspaceId={workspaceId} />
        )}
        <ul className="divide-y">
          {rows.map((commission) => (
            <CommissionRow
              key={commission.id}
              commission={commission}
              workspaceId={workspaceId}
              canReview={canReview}
              busy={review.isPending}
              onReview={(decision) =>
                review.mutate({ id: commission.id, decision })
              }
            />
          ))}
        </ul>
        {commissions.hasNextPage && (
          <Button
            className="mt-4"
            variant="outline"
            disabled={commissions.isFetchingNextPage}
            onClick={() => void commissions.fetchNextPage()}
          >
            {commissions.isFetchingNextPage ? "Loading…" : "Load more"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
