"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { ConnectResult } from "@/components/workspace/connect-result";
import { PaymentProviderTabs } from "@/components/workspace/payment-provider-tabs";
import { useOffersStripeApp } from "@/components/workspace/stripe-connection-card";

/**
 * Where the workspace connects the provider its customers pay through:
 * Stripe, Paddle or Polar. (At /settings/stripe, where Stripe's install
 * flow and older links return.)
 */
export default function PaymentsSettingsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const offersStripeApp = useOffersStripeApp(workspaceId);
  return (
    <>
      <PageHeader
        title="Payments"
        description={
          offersStripeApp
            ? "Connect the account your customers pay through: Stripe (with our Stripe App or a read-only key), Paddle or Polar. We only ever read."
            : "Connect the account your customers pay through: Stripe, Paddle or Polar. We only ever read."
        }
      />
      <Suspense>
        <ConnectResult />
      </Suspense>
      <PaymentProviderTabs workspaceId={workspaceId} />
    </>
  );
}
