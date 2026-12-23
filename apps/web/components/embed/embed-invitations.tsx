"use client";

import { dataOrThrow } from "@dop/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { portalPayoutKeys } from "@/components/payouts/portal-queries";
import { programKeys } from "@/components/program/queries";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardAction,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { api } from "@/lib/api";

const invitationsKey = ["embed-invitations"] as const;

/**
 * Programs a company's app added this account to, by its email. They stay
 * out of the portal until the owner says yes, since any company could name
 * any address.
 */
export function EmbedInvitations() {
  const queryClient = useQueryClient();
  const { data } = useQuery({
    queryKey: invitationsKey,
    queryFn: async ({ signal }) =>
      (await dataOrThrow(api.GET("/v1/me/embed-invitations", { signal })))
        .invitations,
  });
  const accept = useMutation({
    mutationFn: (affiliateId: string) =>
      dataOrThrow(
        api.POST("/v1/me/embed-invitations/{affiliateId}/accept", {
          params: { path: { affiliateId } },
        }),
      ),
    onSuccess: async () => {
      toast.success("Added to your programs");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: invitationsKey }),
        queryClient.invalidateQueries({ queryKey: programKeys.memberships }),
        queryClient.invalidateQueries({ queryKey: portalPayoutKeys.companies }),
      ]);
    },
    onError: () => toast.error("Couldn't accept. Try again."),
  });

  if (!data || data.length === 0) return null;
  return (
    <div className="flex flex-col gap-4">
      {data.map((invitation) => (
        <Card key={invitation.affiliateId}>
          <CardHeader>
            <CardTitle>{invitation.companyName} added you</CardTitle>
            <CardDescription>
              You're an affiliate in {invitation.programName}, through{" "}
              {invitation.companyName}'s app. Add it here to see your links and
              earnings in one place, and to let {invitation.companyName} see
              your payout details.
            </CardDescription>
            <CardAction>
              <Button
                size="sm"
                disabled={accept.isPending}
                onClick={() => accept.mutate(invitation.affiliateId)}
              >
                Add to my programs
              </Button>
            </CardAction>
          </CardHeader>
        </Card>
      ))}
    </div>
  );
}
