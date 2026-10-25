"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { Brand } from "@/components/brand";
import { PageSkeleton, RequireSession } from "@/components/require-session";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Card,
  CardDescription,
  CardFooter,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { queryKeys } from "@/components/workspace/queries";
import { authClient, unwrap } from "@/lib/auth-client";
import { signOut } from "@/lib/sign-out";

function Invitation({ invitationId }: { invitationId: string }) {
  const router = useRouter();
  const queryClient = useQueryClient();
  const invitation = useQuery({
    queryKey: ["invitation", invitationId],
    queryFn: () =>
      unwrap(
        authClient.organization.getInvitation({ query: { id: invitationId } }),
      ),
  });
  const accept = useMutation({
    mutationFn: () =>
      unwrap(authClient.organization.acceptInvitation({ invitationId })),
    onSuccess: async (result) => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.workspaces });
      router.replace(`/workspaces/${result.member.organizationId}`);
    },
  });

  if (invitation.isPending) return <PageSkeleton />;
  if (!invitation.data) {
    return (
      <div className="flex max-w-md flex-col gap-4">
        <Alert variant="destructive">
          <AlertDescription>
            This invitation isn&apos;t valid for your account. It may have
            expired, been cancelled, or been sent to a different email address.
          </AlertDescription>
        </Alert>
        <div className="flex flex-wrap gap-2">
          <Button onClick={() => void signOut(`/invitations/${invitationId}`)}>
            Sign in with another account
          </Button>
          <Button
            variant="outline"
            nativeButton={false}
            render={<Link href="/" />}
          >
            Go home
          </Button>
        </div>
      </div>
    );
  }

  return (
    <Card className="w-full max-w-md">
      <CardHeader>
        <CardTitle>
          <h1 className="font-semibold text-2xl tracking-tight">
            Join {invitation.data.organizationName}
          </h1>
        </CardTitle>
        <CardDescription>
          {invitation.data.inviterEmail} invited you to help run this
          workspace&apos;s affiliate program.
        </CardDescription>
      </CardHeader>
      {accept.error && (
        <Alert variant="destructive" className="mx-6 w-auto">
          <AlertDescription>{accept.error.message}</AlertDescription>
        </Alert>
      )}
      <CardFooter>
        <Button onClick={() => accept.mutate()} disabled={accept.isPending}>
          {accept.isPending ? "Joining…" : "Accept invitation"}
        </Button>
      </CardFooter>
    </Card>
  );
}

export default function InvitationPage() {
  const { invitationId } = useParams<{ invitationId: string }>();
  return (
    <RequireSession>
      <div className="flex min-h-svh flex-col items-center justify-center gap-8 p-6">
        <Brand />
        <Invitation invitationId={invitationId} />
      </div>
    </RequireSession>
  );
}
