"use client";

import { CheckCircle2Icon, TriangleAlertIcon } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";

/** Plain-language versions of the API's Stripe connect failure reasons. */
const failures: Record<string, string> = {
  invalid_state:
    "The connection link expired or was changed. Please start again.",
  session_mismatch:
    "You came back from Stripe signed in as a different user. Sign in as the person who started connecting and try again.",
  forbidden: "Only owners and admins can connect Stripe.",
  denied: "The installation was cancelled on Stripe.",
  mode_mismatch:
    "That Stripe account is in a different mode (test or live) from this environment.",
  account_in_use:
    "That Stripe account is connected to another workspace. Disconnect it there first.",
  app_disabled:
    "This install has no Stripe App. Paste a restricted key instead.",
  oauth_failed: "Stripe couldn't complete the connection. Please try again.",
};

/** Shows how the trip to Stripe ended, from the API's redirect parameters. */
export function ConnectResult() {
  const params = useSearchParams();
  const status = params.get("status");
  if (status === "connected") {
    return (
      <Alert>
        <CheckCircle2Icon />
        <AlertTitle>Stripe connected</AlertTitle>
        <AlertDescription>
          New payments, refunds and subscriptions will now be tracked.
        </AlertDescription>
      </Alert>
    );
  }
  if (status === "error") {
    return (
      <Alert variant="destructive">
        <TriangleAlertIcon />
        <AlertTitle>Stripe wasn&apos;t connected</AlertTitle>
        <AlertDescription>
          {failures[params.get("reason") ?? ""] ?? failures.oauth_failed}
        </AlertDescription>
      </Alert>
    );
  }
  return null;
}
