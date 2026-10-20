"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { PayoutBatches } from "@/components/payouts/batch-list";
import { PayableCard } from "@/components/payouts/payable-card";

export default function PayoutsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Payouts"
        description="Pay promoters what they're owed: download a file for PayPal, Wise or your bank, send the money there, then mark it paid here."
      />
      <PayableCard workspaceId={workspaceId} />
      <PayoutBatches workspaceId={workspaceId} />
    </>
  );
}
