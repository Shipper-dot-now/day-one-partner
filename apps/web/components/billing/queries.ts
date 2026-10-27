"use client";

import { dataOrThrow } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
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

/**
 * Sends the owner to Stripe: Checkout to subscribe, or the billing portal.
 * Checkout comes back to Billing settings, or to the workspace when the
 * card is added from its lock screen.
 */
export function useStripeRedirect(
  workspaceId: string,
  target: "checkout" | "portal",
  returnTo: "billing" | "workspace" = "billing",
) {
  return useMutation({
    mutationFn: () =>
      dataOrThrow(
        target === "checkout"
          ? api.POST("/v1/workspaces/{workspaceId}/billing/checkout", {
              params: { path: { workspaceId }, query: { returnTo } },
            })
          : api.POST("/v1/workspaces/{workspaceId}/billing/portal", {
              params: { path: { workspaceId } },
            }),
      ),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: () => toast.error("Couldn't open Stripe. Try again."),
  });
}

/**
 * Records the Checkout the owner just finished, read straight from Stripe,
 * so the workspace unlocks at once instead of waiting on Stripe's webhook.
 */
export function useConfirmCheckout(workspaceId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (sessionId: string) =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/billing/checkout/confirm", {
          params: { path: { workspaceId } },
          body: { sessionId },
        }),
      ),
    onSuccess: (billing) => {
      queryClient.setQueryData(billingKeys.status(workspaceId), billing);
      toast.success("Card saved. You're all set.");
    },
    onError: () => {
      toast.error("Stripe hasn't confirmed your card yet. Try again shortly.");
    },
  });
}
