"use client";

import { useRouter } from "next/navigation";
import { Brand } from "@/components/brand";
import { EmbedInvitations } from "@/components/embed/embed-invitations";
import { PageHeader } from "@/components/page-header";
import { PayoutDetailsCard } from "@/components/payouts/payout-details-card";
import { ReceivedPayouts } from "@/components/payouts/received-payouts";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { authClient } from "@/lib/auth-client";
import { MembershipCard } from "./membership-card";
import { useMemberships } from "./queries";

function SignOut() {
  const router = useRouter();
  async function signOut() {
    await authClient.signOut();
    router.replace("/sign-in");
  }
  return (
    <Button variant="ghost" size="sm" onClick={() => void signOut()}>
      Sign out
    </Button>
  );
}

/** Where affiliates land: every program they've joined, with their links. */
export function Portal() {
  const { data: memberships, isPending } = useMemberships();
  return (
    <div className="mx-auto flex min-h-svh w-full max-w-3xl flex-col gap-8 p-6 md:p-10">
      <header className="flex items-center justify-between gap-4">
        <Brand />
        <SignOut />
      </header>
      <PageHeader
        title="Your programs"
        description="The companies you promote, what you earn, and your links."
      />
      <EmbedInvitations />
      {isPending || !memberships ? (
        <Skeleton className="h-48 w-full" />
      ) : (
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
              <ReceivedPayouts />
            </>
          )}
        </div>
      )}
    </div>
  );
}
