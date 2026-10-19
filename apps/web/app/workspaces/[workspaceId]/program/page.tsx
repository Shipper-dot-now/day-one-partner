"use client";

import { useParams } from "next/navigation";
import { PageHeader } from "@/components/page-header";
import { ProgramSettings } from "@/components/program/program-settings";

export default function ProgramPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Program"
        description="What affiliates earn and how referrals are tracked."
      />
      <ProgramSettings workspaceId={workspaceId} />
    </>
  );
}
