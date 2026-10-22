"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { CommissionDetail } from "@/components/commissions/commission-detail";
import { PageHeader } from "@/components/page-header";

export default function CommissionDetailPage() {
  const { workspaceId, commissionId } = useParams<{
    workspaceId: string;
    commissionId: string;
  }>();
  return (
    <>
      <PageHeader
        title="Commission details"
        actions={
          <Link
            className="text-sm underline"
            href={`/workspaces/${workspaceId}/commissions`}
          >
            Back to commissions
          </Link>
        }
      />
      <CommissionDetail workspaceId={workspaceId} commissionId={commissionId} />
    </>
  );
}
