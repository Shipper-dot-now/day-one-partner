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
    onSuccess: ({ profile }) => {
      queryClient.setQueryData(portalPayoutKeys.profile, profile);
      toast.success("Payout details saved");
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
