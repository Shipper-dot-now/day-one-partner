"use client";

import { useParams } from "next/navigation";
import { EmbedSetup } from "@/components/embed/embed-setup";
import { PageHeader } from "@/components/page-header";

export default function ReferAFriendPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  return (
    <>
      <PageHeader
        title="Refer-a-friend"
        description="Put your referral page inside your own app, so every customer can promote you without signing up anywhere."
      />
      <EmbedSetup workspaceId={workspaceId} />
    </>
  );
}
