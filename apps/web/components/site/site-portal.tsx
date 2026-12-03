"use client";

import type { Schemas } from "@dop/api-client";
import { useEffect, useState } from "react";
import { PayoutList } from "@/components/payouts/received-payouts";
import { MembershipCard } from "@/components/program/membership-card";
import { QueryReadError } from "@/components/query-read-error";
import { SiteStats } from "@/components/stats/membership-stats";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { Skeleton } from "@/components/ui/skeleton";
import { useHostname } from "./queries";
import { SiteFrame, WithSite } from "./site-pages";
import { passExpired, useSitePass, useSitePortal } from "./site-session";
import { SiteSignIn } from "./site-sign-in";

type Site = Schemas["Site"];
type Sent = { email: string; name: string };

function SignIn({
  site,
  hostname,
  onSignedIn,
}: {
  site: Site;
  hostname: string;
  onSignedIn: (pass: { pass: string; expiresAt: string }) => void;
}) {
  const [sent, setSent] = useState<Sent | null>(null);
  return (
    <Card className="w-full max-w-lg self-center">
      <CardHeader>
        <CardTitle>
          <h1 className="font-semibold text-2xl tracking-tight">
            Your {site.companyName} affiliate account
          </h1>
        </CardTitle>
        <CardDescription>
          Sign in to see your links, earnings and payments.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <SiteSignIn
          hostname={hostname}
          sent={sent}
          onSent={setSent}
          onSignedIn={onSignedIn}
        />
      </CardContent>
    </Card>
  );
}

/** Where payout details are set: on our site, for every company at once. */
function PayoutDetailsNote({ site }: { site: Site }) {
  return (
    <p className="text-muted-foreground text-sm">
      To choose where you're paid, sign in at{" "}
      <a
        href={`${site.appUrl}/portal`}
        className="underline underline-offset-4"
        rel="noopener"
      >
        Day One Partner
      </a>{" "}
      with the same email. Your payout details apply to every program you
      promote, so they're only changed there.
    </p>
  );
}

function Account({ site, hostname }: { site: Site; hostname: string }) {
  const { pass, save } = useSitePass(hostname);
  const portal = useSitePortal(hostname, pass ?? null);
  // A pass that has run out is dropped, which shows the sign-in again.
  useEffect(() => {
    if (passExpired(portal.error)) save(null);
  }, [portal.error, save]);

  if (pass === undefined) return <Skeleton className="h-72 w-full" />;
  if (!pass) {
    return <SignIn site={site} hostname={hostname} onSignedIn={save} />;
  }
  if (portal.isError) {
    return (
      <QueryReadError
        subject="your account"
        retry={() => void portal.refetch()}
        hint="Try again in a moment."
      />
    );
  }
  if (!portal.data) return <Skeleton className="h-72 w-full" />;
  const { memberships, payouts } = portal.data;
  return (
    <div className="flex w-full flex-col gap-4">
      <div className="flex items-center justify-between gap-4">
        <h1 className="font-semibold text-2xl tracking-tight">
          Your affiliate account
        </h1>
        <Button variant="ghost" size="sm" onClick={() => save(null)}>
          Sign out
        </Button>
      </div>
      {memberships.length === 0 && (
        <p className="text-muted-foreground">
          You haven't joined a {site.companyName} program yet.
        </p>
      )}
      {memberships.map((membership) => (
        <MembershipCard
          key={membership.id}
          membership={membership}
          stats={
            <SiteStats
              hostname={hostname}
              pass={pass}
              affiliateId={membership.id}
            />
          }
        />
      ))}
      <PayoutList payouts={payouts} />
      {memberships.some((m) => m.status === "approved") && (
        <PayoutDetailsNote site={site} />
      )}
    </div>
  );
}

/**
 * A company's affiliate portal on its own domain: sign in with an emailed
 * code, then your links, earnings, stats and payments with that company,
 * in its logo and colour.
 */
export function SitePortalPage() {
  const hostname = useHostname();
  return (
    <WithSite>
      {(site) => (
        <SiteFrame site={site} wide>
          {hostname ? (
            <Account site={site} hostname={hostname} />
          ) : (
            <Skeleton className="h-72 w-full" />
          )}
        </SiteFrame>
      )}
    </WithSite>
  );
}
