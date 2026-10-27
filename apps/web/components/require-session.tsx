"use client";

import { usePathname, useRouter } from "next/navigation";
import { type ReactNode, useEffect } from "react";
import { Skeleton } from "@/components/ui/skeleton";
import { authClient } from "@/lib/auth-client";
import { isSigningOut } from "@/lib/sign-out";
import { verifyEmailPath } from "@/lib/verify-email";

/**
 * Renders children for signed-in users with a confirmed email; sends
 * everyone else to sign in. A session from before emails had to be
 * confirmed is sent to confirm it first, with a code on its way.
 */
export function RequireSession({ children }: { children: ReactNode }) {
  const { data: session, isPending } = authClient.useSession();
  const router = useRouter();
  const pathname = usePathname();

  useEffect(() => {
    // Signing out loads the sign-in page itself, with nothing to return to.
    if (isPending || isSigningOut()) return;
    if (!session) {
      router.replace(`/sign-in?next=${encodeURIComponent(pathname)}`);
    } else if (!session.user.emailVerified) {
      router.replace(
        verifyEmailPath({
          email: session.user.email,
          next: pathname,
          send: true,
        }),
      );
    }
  }, [isPending, session, router, pathname]);

  if (!session?.user.emailVerified) return <PageSkeleton />;
  return children;
}

export function PageSkeleton() {
  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-4 p-8">
      <Skeleton className="h-8 w-48" />
      <Skeleton className="h-4 w-72" />
      <Skeleton className="h-40 w-full" />
    </div>
  );
}
