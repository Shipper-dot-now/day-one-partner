"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import { SettingsCard } from "@/components/account/settings-card";
import { PageHeader } from "@/components/page-header";
import { CreateEndpointForm } from "@/components/webhooks/create-endpoint-form";
import { EndpointList } from "@/components/webhooks/endpoint-list";
import { SecretOnce } from "@/components/webhooks/secret-once";
import { useCanManage } from "@/components/workspace/queries";

export default function WebhooksPage() {
  const { workspaceId } = useParams<{ workspaceId: string }>();
  const canManage = useCanManage(workspaceId);
  const [created, setCreated] = useState<string | null>(null);
  return (
    <>
      <PageHeader
        title="Webhooks"
        description="Send your program's events to your own systems or Zapier: new affiliates, commissions and payouts, as signed JSON requests."
      />
      {canManage ? (
        <>
          <SettingsCard
            title="Add an endpoint"
            description="Each request carries webhook-id, webhook-timestamp and webhook-signature headers (Standard Webhooks). Failed requests are retried for about a day."
          >
            <div className="flex flex-col gap-6">
              {created && <SecretOnce secret={created} />}
              <CreateEndpointForm
                workspaceId={workspaceId}
                onCreated={setCreated}
              />
            </div>
          </SettingsCard>
          <SettingsCard
            title="Endpoints"
            description="Turn an endpoint off to pause it, send a test event to check it, or roll its secret if it leaked."
          >
            <EndpointList workspaceId={workspaceId} kind="webhook" />
          </SettingsCard>
        </>
      ) : (
        <SettingsCard
          title="Endpoints"
          description="Ask an owner or admin of this workspace to set up webhooks."
        >
          <p className="text-sm text-muted-foreground">
            Only owners and admins can see and change where events are sent.
          </p>
        </SettingsCard>
      )}
    </>
  );
}
