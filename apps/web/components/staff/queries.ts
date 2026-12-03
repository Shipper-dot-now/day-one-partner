"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { billingKeys } from "@/components/billing/queries";
import { api } from "@/lib/api";

export const staffKeys = {
  me: ["staff", "me"] as const,
  billing: ["staff", "billing-terms"] as const,
  free: (workspaceId: string) => ["staff", "free", workspaceId] as const,
};

/** Whether the signed-in user is Day One Partner staff. */
export function useIsStaff(): boolean {
  const { data } = useQuery({
    queryKey: staffKeys.me,
    queryFn: ({ signal }) => dataOrThrow(api.GET("/v1/me/staff", { signal })),
    staleTime: 5 * 60_000,
  });
  return data?.staff === true;
}

export function useStaffBilling() {
  return useQuery({
    queryKey: staffKeys.billing,
    queryFn: ({ signal }) =>
      dataOrThrow(api.GET("/v1/staff/billing-terms", { signal })),
  });
}

export function useSaveBillingTerms() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: Schemas["SaveBillingTerms"]) =>
      dataOrThrow(api.POST("/v1/staff/billing-terms", { body })),
    onSuccess: (view) => {
      client.setQueryData(staffKeys.billing, view);
      toast.success("Billing terms saved");
    },
  });
}

/** Whether a workspace is exempt from billing. */
export function useFreeWorkspace(workspaceId: string) {
  return useQuery({
    queryKey: staffKeys.free(workspaceId),
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/staff/workspaces/{workspaceId}/free", {
          params: { path: { workspaceId } },
          signal,
        }),
      ),
  });
}

export function useSetFreeWorkspace(workspaceId: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (free: boolean) =>
      dataOrThrow(
        api.PUT("/v1/staff/workspaces/{workspaceId}/free", {
          params: { path: { workspaceId } },
          body: { free },
        }),
      ),
    onSuccess: (saved) => {
      client.setQueryData(staffKeys.free(workspaceId), saved);
      void client.invalidateQueries({
        queryKey: billingKeys.status(workspaceId),
      });
      toast.success(
        saved.free ? "Workspace made free" : "Workspace billed again",
      );
    },
    onError: () => toast.error("Couldn't save. Try again."),
  });
}
