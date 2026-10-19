"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { AffiliatesPanel } from "@/components/program/affiliates-panel";

export default function AffiliatesPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Affiliates"
        description="Who promotes your product, and who's waiting to."
      />
      <AffiliatesPanel workspaceId={workspaceId} />
    </>
  );
}
