"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { AutomaticPayoutsCard } from "@/components/payouts/automatic-payouts-card";
import { PayoutBatches } from "@/components/payouts/batch-list";
import { PayableCard } from "@/components/payouts/payable-card";

export default function PayoutsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Payouts"
        description="Pay promoters what they're owed: send PayPal payouts from your own PayPal account in one click (or every month), or download a file for PayPal, Wise or your bank and mark it paid here."
      />
      <AutomaticPayoutsCard workspaceId={workspaceId} />
      <PayableCard workspaceId={workspaceId} />
      <PayoutBatches workspaceId={workspaceId} />
    </>
  );
}
