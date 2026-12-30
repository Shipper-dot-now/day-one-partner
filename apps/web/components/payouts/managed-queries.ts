"use client";

import { ApiError, dataOrThrow, type Schemas } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { payoutKeys } from "./queries";

const managedKey = (workspaceId: string) =>
  ["payouts", workspaceId, "managed"] as const;
const recipientKey = ["me", "managed-payouts"] as const;

/** Why a request was refused, in words, else a fallback. */
export const problemsOr = (error: Error, fallback: string) =>
  error instanceof ApiError && error.problems.length > 0
    ? error.problems.join(" ")
    : fallback;

/** Whether managed payouts are offered and on, with their terms. */
export function useManagedPayouts(workspaceId: string) {
  return useQuery({
    queryKey: managedKey(workspaceId),
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/managed-payouts", {
          params: { path: { workspaceId } },
          signal,
        }),
      ),
  });
}

function useRefresh(workspaceId: string) {
  const queryClient = useQueryClient();
  return () =>
    queryClient.invalidateQueries({ queryKey: payoutKeys.all(workspaceId) });
}

/** Sends the owner to save the payment method payouts are charged to. */
export function useStartManagedSetup(workspaceId: string) {
  return useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/managed-payouts/setup", {
          params: { path: { workspaceId } },
        }),
      ),
    onSuccess: ({ url }) => window.location.assign(url),
    onError: () => toast.error("Couldn't start the setup. Try again."),
  });
}

/** Back from the payment page: turns managed payouts on. */
export function useFinishManagedSetup(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (sessionId: string) =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/managed-payouts/finish", {
          params: { path: { workspaceId } },
          body: { sessionId },
        }),
      ),
    onSuccess: async () => {
      toast.success("Managed payouts are on");
      await refresh();
    },
    onError: (error) =>
      toast.error(problemsOr(error, "Couldn't turn managed payouts on.")),
  });
}

export function useTurnOffManaged(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.DELETE("/v1/workspaces/{workspaceId}/managed-payouts", {
          params: { path: { workspaceId } },
        }),
      ),
    onSuccess: async () => {
      toast.success("Managed payouts are off");
      await refresh();
    },
    onError: (error) =>
      toast.error(
        error instanceof ApiError && error.message === "managed_payouts_sending"
          ? "Some payouts are still being sent. Try again once they're done."
          : "Couldn't turn managed payouts off. Try again.",
      ),
  });
}

/** What sending a batch's managed payouts would cost, once asked. */
export function useManagedQuote(
  workspaceId: string,
  batchId: string,
  enabled: boolean,
) {
  return useQuery({
    queryKey: [...managedKey(workspaceId), "quote", batchId],
    enabled,
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET(
          "/v1/workspaces/{workspaceId}/payout-batches/{batchId}/managed-quote",
          { params: { path: { workspaceId, batchId } }, signal },
        ),
      ).then((body) => body.quote),
  });
}

export function useSendManaged(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (batchId: string) =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/payout-batches/{batchId}/send", {
          params: { path: { workspaceId, batchId } },
          body: { provider: "managed" },
        }),
      ),
    onSuccess: async ({ queued }) => {
      toast.success(
        `Sending ${queued} managed ${queued === 1 ? "payout" : "payouts"}`,
      );
      await refresh();
    },
    onError: (error) =>
      toast.error(problemsOr(error, "Couldn't send the payouts. Try again.")),
  });
}

/** The signed-in promoter's managed payouts setup. */
export function useManagedRecipient() {
  return useQuery({
    queryKey: recipientKey,
    queryFn: ({ signal }) =>
      dataOrThrow(api.GET("/v1/me/managed-payouts", { signal })),
  });
}

/** Sends the promoter to the payout service's setup page. */
export function useStartOnboarding() {
  return useMutation({
    mutationFn: (country: string) =>
      dataOrThrow(
        api.POST("/v1/me/managed-payouts/onboarding", { body: { country } }),
      ),
    onSuccess: ({ url }) => window.location.assign(url),
  });
}

export function useSubmitTaxForm(onDone: () => void) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (form: Schemas["TaxFormInput"]) =>
      dataOrThrow(api.POST("/v1/me/managed-payouts/tax-form", { body: form })),
    onSuccess: (recipient) => {
      queryClient.setQueryData(recipientKey, recipient);
      toast.success("Tax form saved");
      onDone();
    },
  });
}
