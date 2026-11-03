"use client";

import { useParams } from "next/navigation";
import { CommissionsPanel } from "@/components/commissions/commissions-panel";
import { OpeningBalances } from "@/components/commissions/opening-balances";
import { ReconciliationStatus } from "@/components/commissions/reconciliation-status";
import { CommissionTotals } from "@/components/commissions/totals";
import { PageHeader } from "@/components/page-header";

export default function CommissionsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Commissions"
        description={<ReconciliationStatus workspaceId={workspaceId} />}
      />
      <CommissionTotals workspaceId={workspaceId} />
      <OpeningBalances workspaceId={workspaceId} />
      <CommissionsPanel workspaceId={workspaceId} />
    </>
  );
}
