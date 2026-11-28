"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";

export const portalPayoutKeys = {
  profile: ["me", "payout-profile"] as const,
  received: ["me", "payouts"] as const,
};

export function usePayoutProfile() {
  return useQuery({
    queryKey: portalPayoutKeys.profile,
    queryFn: async ({ signal }) =>
      (await dataOrThrow(api.GET("/v1/me/payout-profile", { signal }))).profile,
  });
}

export function useSavePayoutProfile() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (profile: Schemas["PayoutProfile"]) =>
      dataOrThrow(api.PUT("/v1/me/payout-profile", { body: profile })),
    onSuccess: ({ profile, pending }) => {
      queryClient.setQueryData(portalPayoutKeys.profile, profile);
      if (pending) toast.message("We emailed you a code to confirm the change");
      else toast.success("Payout details saved");
    },
  });
}

/** Applies a change to the payout details with the code we emailed. */
export function useConfirmPayoutProfile(onConfirmed: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (code: string) =>
      dataOrThrow(
        api.POST("/v1/me/payout-profile/confirm", { body: { code } }),
      ),
    onSuccess: ({ profile }) => {
      queryClient.setQueryData(portalPayoutKeys.profile, profile);
      toast.success("Payout details changed");
      onConfirmed();
    },
  });
}

export function useReceivedPayouts() {
  return useQuery({
    queryKey: portalPayoutKeys.received,
    queryFn: async ({ signal }) =>
      (await dataOrThrow(api.GET("/v1/me/payouts", { signal }))).payouts,
  });
}
