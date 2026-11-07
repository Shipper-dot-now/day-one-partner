"use client";

import { ApiError, dataOrThrow, type Schemas } from "@dop/api-client";
import {
  useInfiniteQuery,
  useMutation,
  useQuery,
  useQueryClient,
} from "@tanstack/react-query";
import { api } from "@/lib/api";

export const commissionKeys = {
  all: (workspaceId: string) => ["commissions", workspaceId] as const,
  list: (workspaceId: string, heldOnly: boolean) =>
    ["commissions", workspaceId, "list", heldOnly] as const,
  totals: (workspaceId: string) =>
    ["commissions", workspaceId, "totals"] as const,
  opening: (workspaceId: string) =>
    ["commissions", workspaceId, "opening"] as const,
  reconciliation: (workspaceId: string) =>
    ["reconciliation", workspaceId] as const,
};

const PAGE = 50;

/** Commissions newest first, a page at a time. */
export function useCommissions(workspaceId: string, heldOnly: boolean) {
  return useInfiniteQuery({
    queryKey: commissionKeys.list(workspaceId, heldOnly),
    initialPageParam: null as string | null,
    queryFn: ({ pageParam, signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/commissions", {
          params: {
            path: { workspaceId },
            query: {
              limit: PAGE,
              ...(heldOnly ? { held: "true" as const } : {}),
              ...(pageParam ? { before: pageParam } : {}),
            },
          },
          signal,
        }),
      ),
    getNextPageParam: (page) => page.nextBefore,
  });
}

export function useCommissionTotals(workspaceId: string) {
  return useQuery({
    queryKey: commissionKeys.totals(workspaceId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/commissions/totals", {
            params: { path: { workspaceId } },
            signal,
          }),
        )
      ).totals,
  });
}

/** Balances imported from another platform, by affiliate. */
export function useOpeningBalances(workspaceId: string) {
  return useQuery({
    queryKey: commissionKeys.opening(workspaceId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/commissions/opening-balances", {
            params: { path: { workspaceId } },
            signal,
          }),
        )
      ).balances,
  });
}

export function useReconciliation(workspaceId: string) {
  return useQuery({
    queryKey: commissionKeys.reconciliation(workspaceId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET("/v1/workspaces/{workspaceId}/reconciliation", {
            params: { path: { workspaceId } },
            signal,
          }),
        )
      ).run,
  });
}

export function useCommissionDetail(workspaceId: string, commissionId: string) {
  return useQuery({
    queryKey: [...commissionKeys.all(workspaceId), "detail", commissionId],
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/commissions/{commissionId}", {
          params: { path: { workspaceId, commissionId } },
          signal,
        }),
      ),
  });
}

/** Adjusts a commission by hand; refreshes every commission view after. */
export function useAdjustCommission(
  workspaceId: string,
  commissionId: string,
  onDone: () => void,
) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["CommissionAdjustmentRequest"]) =>
      dataOrThrow(
        api.POST(
          "/v1/workspaces/{workspaceId}/commissions/{commissionId}/adjustments",
          { params: { path: { workspaceId, commissionId } }, body },
        ),
      ),
    onSuccess: async () => {
      onDone();
      await queryClient.invalidateQueries({
        queryKey: commissionKeys.all(workspaceId),
      });
    },
  });
}

export function adjustError(error: Error | null): string | null {
  if (!error) return null;
  if (error instanceof ApiError && error.problems.length > 0)
    return error.problems.join(" ");
  return "Couldn't adjust the commission. Try again.";
}
