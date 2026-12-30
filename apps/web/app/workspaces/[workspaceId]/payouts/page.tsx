"use client";

import { useParams } from "next/navigation";
import { Suspense } from "react";
import { PageHeader } from "@/components/page-header";
import { AutomaticPayoutsCard } from "@/components/payouts/automatic-payouts-card";
import { PayoutBatches } from "@/components/payouts/batch-list";
import { ManagedPayoutsCard } from "@/components/payouts/managed-payouts-card";
import { PayableCard } from "@/components/payouts/payable-card";

export default function PayoutsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Payouts"
        description="See who is owed, pay them, and mark it paid."
      />
      <PayableCard workspaceId={workspaceId} />
      <PayoutBatches workspaceId={workspaceId} />
      <AutomaticPayoutsCard workspaceId={workspaceId} />
      {/* It reads the payment page's return parameter. */}
      <Suspense>
        <ManagedPayoutsCard workspaceId={workspaceId} />
      </Suspense>
    </>
  );
}
