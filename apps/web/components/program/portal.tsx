"use client";

import Link from "next/link";
import { Brand } from "@/components/brand";
import { EmbedInvitations } from "@/components/embed/embed-invitations";
import { PageHeader } from "@/components/page-header";
import { PayoutDetailsCard } from "@/components/payouts/payout-details-card";
import { PortalManagedCard } from "@/components/payouts/portal-managed-card";
import { ReceivedPayouts } from "@/components/payouts/received-payouts";
import { SharePayoutDetailsCard } from "@/components/payouts/share-payout-details-card";
import { QueryReadError } from "@/components/query-read-error";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { signOut } from "@/lib/sign-out";
import { MembershipCard } from "./membership-card";
import { useMemberships } from "./queries";

function AccountLinks() {
  return (
    <div className="flex items-center gap-1">
      <Button
        variant="ghost"
        size="sm"
        nativeButton={false}
        render={<Link href="/settings/account" />}
      >
        Account
      </Button>
      <Button variant="ghost" size="sm" onClick={() => void signOut()}>
        Sign out
      </Button>
    </div>
  );
}

/** Where affiliates land: every program they've joined, with their links. */
export function Portal() {
  const { data: memberships, isError, refetch } = useMemberships();
  return (
    <div className="mx-auto flex min-h-svh w-full max-w-3xl flex-col gap-8 p-6 md:p-10">
      <header className="flex flex-wrap items-center justify-between gap-4">
        <Brand />
        <AccountLinks />
      </header>
      <PageHeader
        title="Your programs"
        description="The companies you promote, what you earn, and your links."
      />
      <EmbedInvitations />
      {isError && (
        <QueryReadError
          subject="your programs"
          retry={() => void refetch()}
          hint="Try again in a moment."
        />
      )}
      {!isError && !memberships && <Skeleton className="h-48 w-full" />}
      {memberships && (
        <div className="flex flex-col gap-4">
          {memberships.length === 0 && (
            <p className="text-muted-foreground">
              You haven't joined any programs yet. Ask a company for its
              affiliate sign-up link.
            </p>
          )}
          {memberships.map((membership) => (
            <MembershipCard key={membership.id} membership={membership} />
          ))}
          {memberships.some((m) => m.status === "approved") && (
            <>
              <PayoutDetailsCard />
              <PortalManagedCard />
              <SharePayoutDetailsCard />
              <ReceivedPayouts />
            </>
          )}
        </div>
      )}
    </div>
  );
}
