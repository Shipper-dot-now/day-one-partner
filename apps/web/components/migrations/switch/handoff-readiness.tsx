"use client";

import type { Schemas } from "@dop/api-client";
import { useSetupCheck } from "@/components/workspace/queries";

type Check = Schemas["SetupCheck"];

/** Setup check's word on whether referred visitors become credited customers. */
export function useHandoffCheck(workspaceId: string): Check | undefined {
  return useSetupCheck(workspaceId).data?.checks.find(
    (check) => check.id === "referral_handoff",
  );
}

/**
 * Whether the old platform's script can go: only once a referred customer
 * has been credited here, which proves the checkout passes the referral.
 */
export function HandoffReadiness({
  check,
  source,
}: {
  check: Check | undefined;
  source: string;
}) {
  if (check?.status === "pass")
    return (
      <p className="mt-2 text-sm" role="status">
        {check.detail} It's safe to turn {source}'s script off.
      </p>
    );
  if (check)
    return (
      <div className="mt-2 space-y-1 text-sm" role="status">
        <p className="font-medium text-destructive">{check.title}</p>
        <p className="text-muted-foreground">
          {check.detail} Keep {source}'s script running until then.
        </p>
      </div>
    );
  return (
    <p className="mt-2 text-sm text-muted-foreground" role="status">
      Keep {source}'s script running until a referred customer is credited here:
      that shows your checkout passes the referral.
    </p>
  );
}
