"use client";

import { dataOrThrow, type Schemas } from "@dop/api-client";
import { useQuery } from "@tanstack/react-query";
import { shortMoney } from "@/components/billing/plan-line";
import { useBilling } from "@/components/billing/queries";
import { useCommissionTotals } from "@/components/commissions/queries";
import { programKeys, usePrograms } from "@/components/program/queries";
import { api } from "@/lib/api";
import { useConnectedProviders, useLivemode, useSetupCheck } from "./queries";
import { useSkippedSteps } from "./skipped-steps";

type Check = Schemas["SetupCheck"];

/** Something the live setup check found wrong with a step. */
export type StepProblem = Pick<Check, "id" | "title" | "detail"> & {
  status: "warn" | "fail";
};

/** The step each of the setup check's findings belongs to. */
const CHECK_STEP: Record<Check["id"], SetupStep["id"]> = {
  program: "program",
  tracking_script: "tracking",
  stripe_connection: "stripe",
  stripe_events: "stripe",
  paddle_connection: "stripe",
  polar_connection: "stripe",
  provider_events: "stripe",
  referral_clicks: "test_sale",
  // Passing the referral at checkout is part of tracking.
  referral_handoff: "tracking",
};

/** Steps whose findings say more than "not set up yet" before they're done. */
const EXPLAINED_EARLY = new Set<SetupStep["id"]>(["tracking", "test_sale"]);

/**
 * What the setup check found wrong with a step: always once the step is
 * done (it worked and then broke), and before that only where the finding
 * says what to do.
 */
function problemsOf(
  step: Pick<SetupStep, "id" | "done">,
  checks: Check[],
): StepProblem[] {
  if (!step.done && !EXPLAINED_EARLY.has(step.id)) return [];
  return checks.flatMap((check) =>
    check.status !== "pass" && CHECK_STEP[check.id] === step.id
      ? [{ ...check, status: check.status }]
      : [],
  );
}

export type SetupStep = {
  id: "program" | "stripe" | "tracking" | "test_sale" | "promoters" | "card";
  title: string;
  description: string;
  href: string;
  done: boolean;
  skipped: boolean;
  problems: StepProblem[];
};

/** Whether the program has any affiliate yet: one row is enough. */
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

/** When the card would be charged. */
function cardLine(plan: NonNullable<Schemas["Billing"]["plan"]>): string {
  const limit = shortMoney(plan.freeUpTo);
  return plan.basis === "mrr"
    ? `Not charged before you pass ${limit} MRR, and we email you first.`
    : `Only charged in months over ${limit}, and we email you first.`;
}

/** Subscriptions with a card on file being charged. */
const PAYING = new Set(["active", "trialing"]);

/**
 * Adding a card, while billing is on. New workspaces did it to get here;
 * earlier ones can skip it, since they owe nothing until told.
 */
function useCardStep(
  workspaceId: string,
): Omit<SetupStep, "skipped" | "problems"> | null {
  const billing = useBilling(workspaceId).data;
  if (!billing?.enabled || !billing.plan) return null;
  return {
    id: "card",
    title: "Add a card",
    description: cardLine(billing.plan),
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
  const connected = useConnectedProviders(workspaceId);
  const live = useLivemode(workspaceId);
  const setupCheck = useSetupCheck(workspaceId);
  const checks = setupCheck.data?.checks ?? [];
  const tracking = checks.find((check) => check.id === "tracking_script");
  const totals = useCommissionTotals(workspaceId).data;
  const promoters = useHasPromoters(workspaceId, program?.id);
  const card = useCardStep(workspaceId);
  const { skipped, skip, unskip } = useSkippedSteps(workspaceId);

  const anyCommission = (totals ?? []).some((total) =>
    [total.pending, total.due, total.held, total.paid].some((a) => a !== "0"),
  );
  const facts: Omit<SetupStep, "skipped" | "problems">[] = [
    {
      id: "program",
      title: "Create your program",
      description: "What affiliates earn, and the page where they sign up.",
      href: `${base}/program`,
      done: Boolean(program),
    },
    {
      id: "stripe",
      title: "Connect payments",
      description: live
        ? "Stripe, Paddle or Polar, live. We only ever read."
        : "Stripe, Paddle or Polar; test mode is fine to start. We only ever read.",
      href: `${base}/settings/stripe`,
      done: Boolean(connected?.length),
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
      title: "Share your affiliate link",
      description: "Send your sign-up page to your first affiliates.",
      href: `${base}/affiliates`,
      done: promoters.data === true,
    },
    ...(card ? [card] : []),
  ];
  const steps: SetupStep[] = facts.map((step) => ({
    ...step,
    skipped: !step.done && skipped.has(step.id),
    problems: problemsOf(step, checks),
  }));

  const finished = steps.filter((step) => step.done || step.skipped).length;
  return {
    steps,
    done: steps.filter((step) => step.done).length,
    finished,
    complete: finished === steps.length,
    loading: programs.isPending,
    /** Runs the live check again: is the script seen, do payments arrive. */
    recheck: () => void setupCheck.refetch(),
    checking: setupCheck.isFetching,
    skip,
    unskip,
  };
}
