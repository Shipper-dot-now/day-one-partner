"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { SetupChecklist } from "@/components/workspace/setup-checklist";

export default function OverviewPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Get your program ready"
        description="Three steps before your first affiliate can start earning. Affiliates, commissions and payouts arrive next."
      />
      <SetupChecklist workspaceId={workspaceId} />
    </>
  );
}
