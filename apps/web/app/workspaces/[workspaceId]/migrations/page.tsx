"use client";
import { useParams } from "next/navigation";
import { MigrationPanel } from "@/components/migrations/panel";
import { PageHeader } from "@/components/page-header";
export default function MigrationsPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Switch to Day One Partner"
        description="Bring your promoters, referral links, customers and unpaid balances."
      />
      <MigrationPanel workspaceId={workspaceId} />
    </>
  );
}
