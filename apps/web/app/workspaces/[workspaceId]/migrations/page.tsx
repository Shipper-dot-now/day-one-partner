"use client";
import { useParams } from "next/navigation";
import { Suspense } from "react";
import { MigrationPanel } from "@/components/migrations/panel";
import { PageHeader } from "@/components/page-header";
import { Skeleton } from "@/components/ui/skeleton";
export default function MigrationsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Switch to Day One Partner"
        description="Bring your affiliates, referral links, customers and unpaid balances."
      />
      <Suspense fallback={<Skeleton className="h-80" />}>
        <MigrationPanel workspaceId={workspaceId} />
      </Suspense>
    </>
  );
}
