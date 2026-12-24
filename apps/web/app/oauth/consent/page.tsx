"use client";

import { useMutation } from "@tanstack/react-query";
import { Suspense } from "react";
import { FormError } from "@/components/form/form-parts";
import {
  type AgentRequest,
  AgentRequestPage,
} from "@/components/oauth/agent-request";
import { Button } from "@/components/ui/button";
import { CardContent, CardFooter } from "@/components/ui/card";
import { agentPowers } from "@/lib/agent-powers";
import { authClient } from "@/lib/auth-client";
import { answerConsent } from "@/lib/oauth-client";

function Powers({ list }: { list: string[] }) {
  return (
    <ul className="list-disc space-y-1.5 pl-5">
      {list.map((power) => (
        <li key={power}>{power}</li>
      ))}
    </ul>
  );
}

/** Asks once per agent and workspace; Better Auth remembers the answer. */
function Consent({ agent }: { agent: AgentRequest }) {
  const workspace = authClient.useActiveOrganization();
  const answer = useMutation({
    mutationFn: answerConsent,
    onSuccess: (url) => window.location.assign(url),
  });
  return (
    <>
      <CardContent className="space-y-4 text-sm">
        <p>
          {agent.name} will act as you in{" "}
          <strong>{workspace.data?.name ?? "this workspace"}</strong>, and
          nowhere else. It can:
        </p>
        <Powers list={agentPowers.anyone} />
        <p>If you&apos;re an owner or admin, it can also:</p>
        <Powers list={agentPowers.managers} />
        <p className="text-muted-foreground">
          {agentPowers.never} Disconnect it any time on the AI agents page.
        </p>
        <FormError error={answer.error} />
      </CardContent>
      <CardFooter className="gap-2">
        <Button onClick={() => answer.mutate(true)} disabled={answer.isPending}>
          Allow
        </Button>
        <Button
          variant="outline"
          onClick={() => answer.mutate(false)}
          disabled={answer.isPending}
        >
          Deny
        </Button>
      </CardFooter>
    </>
  );
}

export default function OAuthConsentPage() {
  return (
    <Suspense>
      <AgentRequestPage title={(agent) => `Connect ${agent.name}?`}>
        {(agent) => <Consent agent={agent} />}
      </AgentRequestPage>
    </Suspense>
  );
}
