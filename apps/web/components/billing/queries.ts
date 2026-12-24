"use client";

import { ApiError, dataOrThrow } from "@dop/api-client";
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

export const COUNTRY_UNAVAILABLE =
  "Day One Partner isn't available in the United Arab Emirates.";

/** The API turned the owner away for a country we can't bill. */
export const isCountryUnavailable = (error: unknown) =>
  error instanceof ApiError && error.message === "country_unavailable";

/**
 * Sends the owner to Stripe Checkout to add a card or subscribe, with the
 * country of their billing address. It comes back to Billing settings, or
 * to the page they were on when the card is added from its lock screen.
 */
export function useAddCard(
  workspaceId: string,
  returnTo: "billing" | "workspace" | "migrations",
) {
  return useMutation({
    mutationFn: (country: string) =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/billing/checkout", {
          params: { path: { workspaceId }, query: { returnTo } },
          body: { country },
        }),
      ),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: (error) => {
      // Said next to the country instead.
      if (isCountryUnavailable(error)) return;
      toast.error("Couldn't open Stripe. Try again.");
    },
  });
}

/** Sends the owner to Stripe's billing portal. */
export function useBillingPortal(workspaceId: string) {
  return useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/billing/portal", {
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
    onError: (error) => {
      if (isCountryUnavailable(error)) {
        void queryClient.invalidateQueries({
          queryKey: billingKeys.status(workspaceId),
        });
        toast.error(COUNTRY_UNAVAILABLE);
        return;
      }
      toast.error("Stripe hasn't confirmed your card yet. Try again shortly.");
    },
  });
}
