"use client";

import { CircleCheckIcon, CircleDashedIcon, RefreshCwIcon } from "lucide-react";
import Link from "next/link";
import { CodeBlock } from "@/components/code-block";
import { useCommissionTotals } from "@/components/commissions/queries";
import { usePrograms } from "@/components/program/queries";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import {
  useConnectedProviders,
  useLivemode,
} from "@/components/workspace/queries";
import { providerName } from "@/lib/payment-providers";
import { cn } from "@/lib/utils";

function CommissionStatus({ workspaceId }: { workspaceId: string }) {
  const { data, isFetching, refetch } = useCommissionTotals(workspaceId);
  const recorded = (data ?? []).some((total) =>
    [total.pending, total.due, total.held, total.paid].some((a) => a !== "0"),
  );
  if (recorded) {
    return (
      <p className="flex items-center gap-2 font-medium text-sm">
        <CircleCheckIcon className="size-5 text-emerald-600" />
        Commission recorded.{" "}
        <Link
          className="underline underline-offset-4"
          href={`/workspaces/${workspaceId}/commissions`}
        >
          See it on Commissions
        </Link>
      </p>
    );
  }
  return (
    <div className="flex flex-wrap items-center justify-between gap-3">
      <p className="flex items-center gap-2 text-muted-foreground text-sm">
        <CircleDashedIcon className="size-5" />
        No commission yet. It shows up a few seconds after the payment.
      </p>
      <Button
        size="sm"
        variant="outline"
        onClick={() => void refetch()}
        disabled={isFetching}
      >
        <RefreshCwIcon className={cn(isFetching && "animate-spin")} />
        {isFetching ? "Checking…" : "Check again"}
      </Button>
    </div>
  );
}

/** The purchase step: a test card in test mode, a refunded real one live. */
function Purchase({ live, provider }: { live: boolean; provider: string }) {
  return live ? (
    <li>
      Buy your cheapest plan with a real card, then refund it in {provider}. The
      refund takes the commission back.
    </li>
  ) : (
    <li>
      Buy anything with the test card <code>4242 4242 4242 4242</code>, any
      future date and any CVC.
    </li>
  );
}

/**
 * The proof it works: join your own program, buy through your link, and
 * watch the commission arrive. Our self-referral check holds it for
 * review, which is expected here.
 */
export function TestSale({ workspaceId }: { workspaceId: string }) {
  const program = usePrograms(workspaceId).data?.[0];
  const live = useLivemode(workspaceId) === true;
  const provider = providerName(useConnectedProviders(workspaceId));
  return (
    <Card id="test-sale" className="scroll-mt-20">
      <CardHeader>
        <CardTitle>Make a test sale</CardTitle>
        <CardDescription>
          See a commission appear before any real affiliate joins. Connect
          payments first.
        </CardDescription>
        <CardAction>
          <Button
            size="sm"
            variant="ghost"
            nativeButton={false}
            render={
              <Link href={`/workspaces/${workspaceId}/settings/stripe`} />
            }
          >
            Payments
          </Button>
        </CardAction>
      </CardHeader>
      <CardContent className="space-y-4">
        {program ? (
          <>
            <p className="text-sm">
              1. Open your sign-up page in a private window and join as a
              affiliate, using another email address.
            </p>
            <CodeBlock code={program.signupUrl} />
          </>
        ) : (
          <p className="text-sm">
            1.{" "}
            <Link
              className="underline underline-offset-4"
              href={`/workspaces/${workspaceId}/program`}
            >
              Create your program
            </Link>{" "}
            to get a sign-up page, then join it as an affiliate.
          </p>
        )}
        <ol className="list-decimal space-y-1 pl-5 text-sm" start={2}>
          {program?.approval === "manual" && (
            <li>Approve yourself on Affiliates.</li>
          )}
          <li>Copy your affiliate link and open it.</li>
          <Purchase live={live} provider={provider} />
        </ol>
        <p className="text-muted-foreground text-xs">
          Buying through your own link looks like a self-referral, so the
          commission is held for review. That&apos;s expected for a test.
        </p>
        <CommissionStatus workspaceId={workspaceId} />
      </CardContent>
    </Card>
  );
}
