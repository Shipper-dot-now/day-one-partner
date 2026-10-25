"use client";

import { dataOrThrow } from "@dop/api-client";
import { useQuery } from "@tanstack/react-query";
import { useCommissionTotals } from "@/components/commissions/queries";
import { programKeys, usePrograms } from "@/components/program/queries";
import { api } from "@/lib/api";
import { useSetupCheck, useStripeConnection } from "./queries";
import { useSkippedSteps } from "./skipped-steps";

export type SetupStep = {
  id: "program" | "stripe" | "tracking" | "test_sale" | "promoters";
  title: string;
  description: string;
  href: string;
  done: boolean;
  skipped: boolean;
};

/** Whether the program has any promoter yet: one row is enough. */
function useHasPromoters(workspaceId: string, programId: string | undefined) {
  return useQuery({
    queryKey: [...programKeys.affiliates(programId ?? ""), "any"],
    enabled: Boolean(programId),
    queryFn: async ({ signal }) =>
      (
        await dataOrThrow(
          api.GET(
            "/v1/workspaces/{workspaceId}/programs/{programId}/affiliates",
            {
              params: {
                path: { workspaceId, programId: programId ?? "" },
                query: { search: "", limit: 1 },
              },
              signal,
            },
          ),
        )
      ).affiliates.length > 0,
  });
}

/**
 * The steps from sign-up to a first tracked sale, each worked out from what
 * the workspace has really done. People can skip any of them; nothing in
 * the dashboard waits for them.
 */
export function useSetupSteps(workspaceId: string) {
  const base = `/workspaces/${workspaceId}`;
  const programs = usePrograms(workspaceId);
  const program = programs.data?.[0];
  const stripe = useStripeConnection(workspaceId);
  const connection = stripe.data?.connection;
  const tracking = useSetupCheck(workspaceId).data?.checks.find(
    (check) => check.id === "tracking_script",
  );
  const totals = useCommissionTotals(workspaceId).data;
  const promoters = useHasPromoters(workspaceId, program?.id);
  const { skipped, skip, unskip } = useSkippedSteps(workspaceId);

  const anyCommission = (totals ?? []).some((total) =>
    [total.pending, total.due, total.held, total.paid].some((a) => a !== "0"),
  );
  const facts: Omit<SetupStep, "skipped">[] = [
    {
      id: "program",
      title: "Create your program",
      description: "What promoters earn, and the page where they sign up.",
      href: `${base}/program`,
      done: Boolean(program),
    },
    {
      id: "stripe",
      title: "Connect Stripe",
      description: stripe.data?.keySetup.livemode
        ? "Your live Stripe account. We only ever read."
        : "Test mode is fine to start. We only ever read.",
      href: `${base}/settings/stripe`,
      done: connection?.status === "active",
    },
    {
      id: "tracking",
      title: "Add tracking",
      description: "One script, discount codes, or let your AI tool do it.",
      href: `${base}/tracking`,
      done: tracking !== undefined && tracking.status !== "fail",
    },
    {
      id: "test_sale",
      title: "Make a test sale",
      description: "Buy through your own link and watch the commission appear.",
      href: `${base}/tracking#test-sale`,
      done: anyCommission,
    },
    {
      id: "promoters",
      title: "Share your promoter link",
      description: "Send your sign-up page to your first promoters.",
      href: `${base}/affiliates`,
      done: promoters.data === true,
    },
  ];
  const steps: SetupStep[] = facts.map((step) => ({
    ...step,
    skipped: !step.done && skipped.has(step.id),
  }));

  const finished = steps.filter((step) => step.done || step.skipped).length;
  return {
    steps,
    done: steps.filter((step) => step.done).length,
    finished,
    complete: finished === steps.length,
    loading: programs.isPending,
    skip,
    unskip,
  };
}
