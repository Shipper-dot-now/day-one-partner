"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { SetupCheckCard } from "@/components/workspace/setup-check";
import { SetupChecklist } from "@/components/workspace/setup-checklist";

export default function OverviewPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Get your program ready"
        description="Three steps before your first affiliate can start earning. Affiliates, commissions and payouts arrive next."
      />
      <div className="flex flex-col gap-6">
        <SetupChecklist workspaceId={workspaceId} />
        <SetupCheckCard workspaceId={workspaceId} />
      </div>
    </>
  );
}
