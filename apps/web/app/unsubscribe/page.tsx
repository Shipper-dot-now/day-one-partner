"use client";

import { useSearchParams } from "next/navigation";
import { Suspense } from "react";
import {
  useSetSubscription,
  useSubscription,
} from "@/components/announcements/queries";
import { Brand } from "@/components/brand";
import { PageSkeleton } from "@/components/require-session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";

/**
 * Where an announcement's "stop these emails" link lands. Opening it
 * changes nothing (mail scanners open links); the person presses the
 * button. No sign-in: the token in the link is the key.
 */
function StopEmails({ token }: { token: string }) {
  const subscription = useSubscription(token);
  const change = useSetSubscription(token);
  if (token && subscription.isPending) return <PageSkeleton />;
  if (!subscription.data)
    return (
      <Alert variant="destructive" className="max-w-md">
        <AlertDescription>
          This link isn&apos;t valid. Copy the whole link from the email and try
          again.
        </AlertDescription>
      </Alert>
    );
  const { companyName, subscribed } = subscription.data;
  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>
          <h1 className="font-semibold text-2xl tracking-tight">
            {subscribed
              ? `Stop announcements from ${companyName}?`
              : "You won't get these emails anymore"}
          </h1>
        </CardTitle>
        <CardDescription>
          {subscribed
            ? `${companyName} won't be able to email you its affiliate announcements. You'll still get emails about your own earnings and payouts.`
            : `${companyName}'s announcements are stopped. Emails about your own earnings and payouts still come.`}
        </CardDescription>
      </CardHeader>
      {change.error && (
        <Alert variant="destructive" className="mx-6 w-auto">
          <AlertDescription>
            Couldn&apos;t save that. Try again.
          </AlertDescription>
        </Alert>
      )}
      <CardFooter>
        <Button
          variant={subscribed ? "default" : "outline"}
          disabled={change.isPending}
          onClick={() => change.mutate(!subscribed)}
        >
          {subscribed ? "Stop these emails" : "Start them again"}
        </Button>
      </CardFooter>
    </Card>
  );
}

function FromLink() {
  const token = useSearchParams().get("token") ?? "";
  return <StopEmails token={/^[0-9a-f]{32}$/.test(token) ? token : ""} />;
}

export default function UnsubscribePage() {
  return (
    <div className="flex min-h-svh flex-col items-center justify-center gap-8 p-6">
      <Brand />
      <Suspense fallback={<PageSkeleton />}>
        <FromLink />
      </Suspense>
    </div>
  );
}
