"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { ExportButton } from "@/components/exports/export-button";
import { QueryReadError } from "@/components/query-read-error";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import {
  NativeSelect,
  NativeSelectOption,
} from "@/components/ui/native-select";
import { Skeleton } from "@/components/ui/skeleton";
import { useCanManage } from "@/components/workspace/queries";
import { api } from "@/lib/api";
import { AffiliateRow } from "./affiliate-row";
import { type AffiliateFilter, programKeys, useAffiliates } from "./queries";

type Decision = "approve" | "reject" | "suspend";

function useDecision(workspaceId: string, programId: string) {
  const queryClient = useQueryClient();
  return useMutation({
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
        queryKey: programKeys.affiliates(programId),
      }),
    onError: () => toast.error("Couldn't update the affiliate. Try again."),
  });
}

export function AffiliateList({
  workspaceId,
  program,
}: {
  workspaceId: string;
  program: Schemas["Program"];
}) {
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<AffiliateFilter["status"]>("all");
  const list = useAffiliates(workspaceId, program.id, {
    search: search.trim(),
    status,
  });
  const canManage = useCanManage(workspaceId);
  const decide = useDecision(workspaceId, program.id);
  const rows = list.data?.pages.flatMap((page) => page.affiliates) ?? [];
  const first = list.data?.pages[0];
  return (
    <Card>
      <CardHeader>
        <CardTitle>Affiliates</CardTitle>
        <CardDescription>
          {first
            ? `${first.total} matching · ${first.pending} waiting for review across this program`
            : "Find affiliates by name, email or status."}
        </CardDescription>
        <CardAction>
          <ExportButton
            workspaceId={workspaceId}
            kind="affiliates"
            programId={program.id}
          />
        </CardAction>
        <div className="flex flex-col gap-3 sm:flex-row">
          <Input
            aria-label="Search affiliates"
            placeholder="Search name or email"
            maxLength={200}
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
          <NativeSelect
            aria-label="Affiliate status"
            className="w-full sm:w-fit"
            value={status}
            onChange={(event) =>
              setStatus(event.target.value as AffiliateFilter["status"])
            }
          >
            <NativeSelectOption value="all">All statuses</NativeSelectOption>
            <NativeSelectOption value="pending">Pending</NativeSelectOption>
            <NativeSelectOption value="approved">Approved</NativeSelectOption>
            <NativeSelectOption value="rejected">Rejected</NativeSelectOption>
            <NativeSelectOption value="suspended">Suspended</NativeSelectOption>
          </NativeSelect>
        </div>
      </CardHeader>
      <CardContent aria-busy={list.isFetching}>
        {list.isPending && <Skeleton className="h-48 w-full" />}
        {list.isError && (
          <QueryReadError
            subject="affiliates"
            retry={() => {
              void list.refetch();
            }}
          />
        )}
        {first && rows.length === 0 && (
          <p className="text-muted-foreground text-sm">
            {search.trim() || status !== "all"
              ? "No affiliates match these filters."
              : "No one has applied yet."}
          </p>
        )}
        <ul className="divide-y">
          {rows.map((affiliate) => (
            <AffiliateRow
              key={affiliate.id}
              affiliate={affiliate}
              workspaceId={workspaceId}
              programId={program.id}
              canManage={canManage}
              busy={decide.isPending}
              onDecide={(decision) =>
                decide.mutate({ id: affiliate.id, decision })
              }
            />
          ))}
        </ul>
        {list.hasNextPage && (
          <Button
            className="mt-4"
            variant="outline"
            disabled={list.isFetchingNextPage}
            onClick={() => void list.fetchNextPage()}
          >
            {list.isFetchingNextPage ? "Loading…" : "Load more affiliates"}
          </Button>
        )}
      </CardContent>
    </Card>
  );
}
