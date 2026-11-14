"use client";

import { dataOrThrow } from "@dop/api-client";
import { useQuery } from "@tanstack/react-query";
import { useBilling } from "@/components/billing/queries";
import { useCommissionTotals } from "@/components/commissions/queries";
import { programKeys, usePrograms } from "@/components/program/queries";
import { api } from "@/lib/api";
import { formatMoney } from "@/lib/money";
import {
  useProviderConnection,
  useSetupCheck,
  useStripeConnection,
} from "./queries";
import { useSkippedSteps } from "./skipped-steps";

export type SetupStep = {
  id: "program" | "stripe" | "tracking" | "test_sale" | "promoters" | "card";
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

/** Subscriptions with a card on file being charged. */
const PAYING = new Set(["active", "trialing"]);

/**
 * Adding a card, while billing is on: optional, since a workspace only
 * pays in months its promoters bring in more than the free limit.
 */
function useCardStep(workspaceId: string): Omit<SetupStep, "skipped"> | null {
  const billing = useBilling(workspaceId).data;
  if (!billing?.enabled || !billing.plan) return null;
  return {
    id: "card",
    title: "Add a card",
    description: `Only charged in months your promoters bring in over ${formatMoney(billing.plan.freeUpTo)}.`,
    href: `/workspaces/${workspaceId}/settings/billing`,
    done: PAYING.has(billing.subscription?.status ?? ""),
  };
}

/**
 * The steps from sign-up to a first tracked sale, each worked out from what
 * the workspace has really done, and adding a card for later. People can
 * skip any of them; nothing in the dashboard waits for them.
 */
export function useSetupSteps(workspaceId: string) {
  const base = `/workspaces/${workspaceId}`;
  const programs = usePrograms(workspaceId);
  const program = programs.data?.[0];
  const stripe = useStripeConnection(workspaceId);
  const paddle = useProviderConnection(workspaceId, "paddle");
  const polar = useProviderConnection(workspaceId, "polar");
  const connected = [stripe, paddle, polar].some(
    (query) => query.data?.connection?.status === "active",
  );
  const tracking = useSetupCheck(workspaceId).data?.checks.find(
    (check) => check.id === "tracking_script",
  );
  const totals = useCommissionTotals(workspaceId).data;
  const promoters = useHasPromoters(workspaceId, program?.id);
  const card = useCardStep(workspaceId);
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
      title: "Connect payments",
      description: stripe.data?.keySetup.livemode
        ? "Stripe, Paddle or Polar, live. We only ever read."
        : "Stripe, Paddle or Polar; test mode is fine to start. We only ever read.",
      href: `${base}/settings/stripe`,
      done: connected,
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
    ...(card ? [card] : []),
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
