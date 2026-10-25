"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";

export const staffKeys = {
  me: ["staff", "me"] as const,
  billing: ["staff", "billing-terms"] as const,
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
