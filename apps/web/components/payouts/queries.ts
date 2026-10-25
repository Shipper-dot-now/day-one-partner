"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { commissionKeys } from "@/components/commissions/queries";
import { api } from "@/lib/api";

export type PayoutFileFormat = "csv" | "paypal" | "wise";

export const payoutKeys = {
  all: (workspaceId: string) => ["payouts", workspaceId] as const,
  payable: (workspaceId: string) =>
    ["payouts", workspaceId, "payable"] as const,
  batches: (workspaceId: string) =>
    ["payouts", workspaceId, "batches"] as const,
};

export function usePayable(workspaceId: string) {
  return useQuery({
    queryKey: payoutKeys.payable(workspaceId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/payouts/payable", {
            params: { path: { workspaceId } },
            signal,
          }),
        )
      ).payable,
  });
}

export function usePayoutBatches(workspaceId: string) {
  return useQuery({
    queryKey: payoutKeys.batches(workspaceId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/payout-batches", {
            params: { path: { workspaceId } },
            signal,
          }),
        )
      ).batches,
  });
}

/** Payout changes move balances, so commission totals refresh too. */
function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    Promise.all([
      queryClient.invalidateQueries({ queryKey: payoutKeys.all(workspaceId) }),
      queryClient.invalidateQueries({
        queryKey: commissionKeys.all(workspaceId),
      }),
    ]);
}

export function useCreateBatch(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/payout-batches", {
          params: { path: { workspaceId } },
        }),
      ),
    onSuccess: () => toast.success("Payout created. Download a file to pay."),
    onError: () => toast.error("Couldn't create the payout. Try again."),
    onSettled: refresh,
  });
}

export function useMarkPaid(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: { batchId: string; payoutIds?: string[] }) =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/payout-batches/{batchId}/paid", {
          params: { path: { workspaceId, batchId: input.batchId } },
          body: input.payoutIds ? { payoutIds: input.payoutIds } : {},
        }),
      ),
    onSuccess: ({ paid }) =>
      toast.success(
        paid === 1 ? "1 payout marked paid" : `${paid} payouts marked paid`,
      ),
    onError: () => toast.error("Couldn't mark the payouts paid. Try again."),
    onSettled: refresh,
  });
}

export function useCancelPayout(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (payoutId: string) =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/payouts/{payoutId}/cancel", {
          params: { path: { workspaceId, payoutId } },
        }),
      ),
    onSuccess: () => toast.success("Payout cancelled"),
    onError: () => toast.error("Couldn't cancel the payout. Try again."),
    onSettled: refresh,
  });
}

export function useReturnPayout(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (payoutId: string) =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/payouts/{payoutId}/returned", {
          params: { path: { workspaceId, payoutId } },
        }),
      ),
    onSuccess: () => toast.success("Marked returned: it's owed again"),
    onError: () => toast.error("Couldn't save that. Try again."),
    onSettled: refresh,
  });
}

const FILE_NAME = /filename="([^"]+)"/;

/** Downloads one currency of a batch, named as the API names it. */
export async function downloadPayoutFile(input: {
  workspaceId: string;
  batch: Schemas["PayoutBatch"];
  format: PayoutFileFormat;
  currency: string;
}) {
  const call = api.GET(
    "/v1/workspaces/{workspaceId}/payout-batches/{batchId}/files/{format}",
    {
      params: {
        path: {
          workspaceId: input.workspaceId,
          batchId: input.batch.id,
          format: input.format,
        },
        query: { currency: input.currency },
      },
      parseAs: "blob",
    },
  );
  const blob = await dataOrThrow(call);
  const { response } = await call;
  const name =
    FILE_NAME.exec(response.headers.get("content-disposition") ?? "")?.[1] ??
    `payouts-${input.currency}.csv`;
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = name;
  link.click();
  // Some browsers (Safari) cancel a download whose address goes at once.
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
