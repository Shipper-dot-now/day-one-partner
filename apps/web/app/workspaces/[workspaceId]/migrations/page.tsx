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
        description="Import your existing affiliate records and review them before switching."
      />
      <MigrationPanel workspaceId={workspaceId} />
    </>
  );
}
