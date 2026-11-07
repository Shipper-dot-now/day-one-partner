"use client";

import { ApiError, dataOrThrow } from "@dop/api-client";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "@/lib/api";
import { type CommissionFormValues, commissionOf } from "./commission-values";
import { programKeys } from "./queries";

/** One affiliate, in the program whose list shows them. */
export type RateScope = {
  workspaceId: string;
  programId: string;
  affiliateId: string;
};

const path =
  "/v1/workspaces/{workspaceId}/affiliates/{affiliateId}/commission" as const;

function useRefreshAffiliates(programId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({
      queryKey: programKeys.affiliates(programId),
    });
}

/** Sets (or changes) the affiliate's custom rate. */
export function useSetRate(scope: RateScope, onSaved: () => void) {
  const refresh = useRefreshAffiliates(scope.programId);
  const { workspaceId, affiliateId } = scope;
  return useMutation({
    mutationFn: (values: CommissionFormValues) =>
      dataOrThrow(
        api.PUT(path, {
          params: { path: { workspaceId, affiliateId } },
          body: commissionOf(values),
        }),
      ),
    onSuccess: async () => {
      onSaved();
      await refresh();
    },
  });
}

/** Puts the affiliate back on the program's rule. */
export function useRemoveRate(scope: RateScope) {
  const refresh = useRefreshAffiliates(scope.programId);
  const { workspaceId, affiliateId } = scope;
  return useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.DELETE(path, { params: { path: { workspaceId, affiliateId } } }),
      ),
    onSuccess: refresh,
  });
}

export function rateError(error: Error | null): string | null {
  if (!error) return null;
  if (error instanceof ApiError && error.status === 422) {
    return error.problems.join(" ") || "That rate can't be used.";
  }
  return "Couldn't update the rate. Try again.";
}
