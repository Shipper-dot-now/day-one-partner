"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { ConnectResult } from "@/components/workspace/connect-result";
import { ProviderConnectionCard } from "@/components/workspace/provider-connection-card";
import {
  offersStripeApp,
  StripeConnectionCard,
} from "@/components/workspace/stripe-connection-card";

/**
 * Where the workspace connects the provider its customers pay through:
 * Stripe, Paddle or Polar. (At /settings/stripe, where Stripe's install
 * flow and older links return.)
 */
export default function PaymentsSettingsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Payments"
        description={
          offersStripeApp(workspaceId)
            ? "Connect the account your customers pay through: Stripe (with our Stripe App or a read-only key), Paddle or Polar. We only ever read."
            : "Connect the account your customers pay through: Stripe, Paddle or Polar. We only ever read."
        }
      />
      <Suspense>
        <ConnectResult />
      </Suspense>
      <div className="space-y-6">
        <StripeConnectionCard workspaceId={workspaceId} />
        <ProviderConnectionCard
          workspaceId={workspaceId}
          provider="paddle"
          description="We read completed transactions and refunds through a webhook we add to your Paddle account, and check hourly for anything it missed."
        />
        <ProviderConnectionCard
          workspaceId={workspaceId}
          provider="polar"
          description="We read paid orders, refunds and disputes through a webhook we add to your Polar organization, and check hourly for anything it missed."
        />
      </div>
    </>
  );
}
