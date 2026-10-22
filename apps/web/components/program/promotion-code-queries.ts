"use client";

import { ApiError, dataOrThrow } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";

export type PromotionScope = { workspaceId: string; affiliateId: string };
const path =
  "/v1/workspaces/{workspaceId}/affiliates/{affiliateId}/promotion-codes";
const key = (scope: PromotionScope) =>
  ["promotion-codes", scope.workspaceId, scope.affiliateId] as const;

export function usePromotionCodes(scope: PromotionScope) {
  return useQuery({
    queryKey: key(scope),
    queryFn: async ({ signal }) =>
      (await dataOrThrow(api.GET(path, { params: { path: scope }, signal })))
        .assignments,
  });
}

export function useAssignPromotionCode(scope: PromotionScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (values: { promotionCodeId: string }) =>
      dataOrThrow(api.POST(path, { params: { path: scope }, body: values })),
    onSuccess: () => {
      toast.success("Code assigned");
      return queryClient.invalidateQueries({ queryKey: key(scope) });
    },
  });
}

export function useDisablePromotionCode(scope: PromotionScope) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (assignmentId: string) =>
      dataOrThrow(
        api.DELETE(`${path}/{assignmentId}`, {
          params: { path: { ...scope, assignmentId } },
        }),
      ),
    onSuccess: () => {
      toast.success("Code disabled");
      return queryClient.invalidateQueries({ queryKey: key(scope) });
    },
  });
}

const errors: Record<string, string> = {
  stripe_not_connected: "Connect Stripe before assigning a discount code.",
  promotion_code_unavailable:
    "Stripe couldn't read that promotion code. Check its ID and your key's permission to read promotion codes.",
  promotion_code_inactive:
    "That promotion code is inactive or belongs to a different Stripe mode.",
  affiliate_not_approved:
    "Approve this affiliate before assigning a discount code.",
  stripe_connection_changed:
    "The Stripe connection changed. Refresh and try again.",
  promotion_code_already_assigned:
    "That code has already been assigned. Codes keep their original owner after being disabled; use a new Stripe promotion code.",
};

export function assignmentError(error: Error | null) {
  if (!error) return null;
  if (error instanceof ApiError)
    return errors[error.message] ?? "Couldn't save this change. Try again.";
  return "Couldn't save this change. Try again.";
}
