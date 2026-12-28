"use client";

import { ApiError, dataOrThrow } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { payoutKeys } from "./queries";

const automaticKey = (workspaceId: string) =>
  ["payouts", workspaceId, "automatic"] as const;

/** The connected PayPal account and the monthly schedule. */
export function useAutomaticPayouts(workspaceId: string) {
  return useQuery({
    queryKey: automaticKey(workspaceId),
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/workspaces/{workspaceId}/automatic-payouts", {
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

export function useConnectPayPal(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (body: { clientId: string; clientSecret: string }) =>
      dataOrThrow(
        api.PUT("/v1/workspaces/{workspaceId}/automatic-payouts/paypal", {
          params: { path: { workspaceId } },
          body,
        }),
      ),
    onSuccess: async () => {
      toast.success("PayPal connected");
      await refresh();
    },
  });
}

export function useDisconnectPayPal(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: () =>
      dataOrThrow(
        api.DELETE("/v1/workspaces/{workspaceId}/automatic-payouts/paypal", {
          params: { path: { workspaceId } },
        }),
      ),
    onSuccess: async () => {
      toast.success("PayPal disconnected");
      await refresh();
    },
    onError: () => toast.error("Couldn't disconnect PayPal. Try again."),
  });
}

export function useSaveSchedule(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (dayOfMonth: number | null) =>
      dataOrThrow(
        api.PUT("/v1/workspaces/{workspaceId}/automatic-payouts/schedule", {
          params: { path: { workspaceId } },
          body: { dayOfMonth },
        }),
      ),
    onSuccess: async (_data, dayOfMonth) => {
      toast.success(
        dayOfMonth === null
          ? "Automatic payouts are off"
          : "Automatic payouts are on",
      );
      await refresh();
    },
  });
}

export function useSendBatch(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (batchId: string) =>
      dataOrThrow(
        api.POST("/v1/workspaces/{workspaceId}/payout-batches/{batchId}/send", {
          params: { path: { workspaceId, batchId } },
          body: { provider: "paypal" },
        }),
      ),
    onSuccess: async ({ queued }) => {
      toast.success(
        `Sending ${queued} ${queued === 1 ? "payout" : "payouts"} with PayPal`,
      );
      await refresh();
    },
    // A payout in a downloaded file, or more than is owed now: say which,
    // since trying again would be refused the same way.
    onError: (error) =>
      toast.error(
        error instanceof ApiError && error.problems.length > 0
          ? error.problems.join(" ")
          : "Couldn't send with PayPal. Try again.",
      ),
  });
}

/** Settles a payout stuck being sent, after the company checked PayPal. */
export function useSettleByHand(workspaceId: string) {
  const refresh = useRefresh(workspaceId);
  return useMutation({
    mutationFn: (input: { payoutId: string; outcome: "paid" | "not_sent" }) =>
      dataOrThrow(
        api.POST(
          "/v1/workspaces/{workspaceId}/payouts/{payoutId}/settle-by-hand",
          {
            params: { path: { workspaceId, payoutId: input.payoutId } },
            body: { outcome: input.outcome },
          },
        ),
      ),
    onSuccess: async (_data, { outcome }) => {
      toast.success(
        outcome === "paid" ? "Recorded as paid" : "Recorded as not sent",
      );
      await refresh();
    },
    // PayPal may still have it: say why, rather than "try again".
    onError: (error) =>
      toast.error(
        error instanceof ApiError && error.problems.length > 0
          ? error.problems.join(" ")
          : "Couldn't record that. Try again.",
      ),
  });
}
