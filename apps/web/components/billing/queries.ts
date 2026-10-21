"use client";

import { dataOrThrow } from "@dop/api-client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";

export const billingKeys = {
  status: (workspaceId: string) => ["billing", workspaceId] as const,
};

export function useBilling(workspaceId: string) {
  return useQuery({
    queryKey: billingKeys.status(workspaceId),
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/billing", {
          params: { path: { workspaceId } },
          signal,
        }),
      ),
  });
}

/** Sends the owner to Stripe: Checkout to subscribe, or the billing portal. */
export function useStripeRedirect(
  workspaceId: string,
  target: "checkout" | "portal",
) {
  return useMutation({
    mutationFn: () =>
      dataOrThrow(
        target === "checkout"
          ? api.POST("/v1/workspaces/{workspaceId}/billing/checkout", {
              params: { path: { workspaceId } },
            })
          : api.POST("/v1/workspaces/{workspaceId}/billing/portal", {
              params: { path: { workspaceId } },
            }),
      ),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: () => toast.error("Couldn't open Stripe. Try again."),
  });
}
