"use client";

import { useMutation } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { authClient, unwrap } from "@/lib/auth-client";
import { GoogleIcon } from "./google-icon";
import { useSignInMethods } from "./sign-in-methods";

/**
 * "Continue with Google", above the email form, when Google is configured.
 * Google returns to `next`; a failure comes back to sign-in with `?error=`.
 */
export function SocialSignIn({ next }: { next: string }) {
  const providers = useSignInMethods().data?.socialProviders ?? [];
  const google = useMutation({
    // Better Auth's client navigates to Google once this resolves.
    mutationFn: () =>
      unwrap(
        authClient.signIn.social({
          provider: "google",
          callbackURL: next,
          errorCallbackURL: `/sign-in?next=${encodeURIComponent(next)}`,
        }),
      ),
  });
  if (!providers.includes("google")) return null;

  const leaving = google.isPending || google.isSuccess;
  return (
    <div className="flex flex-col gap-6">
      <Button
        type="button"
        variant="outline"
        size="lg"
        onClick={() => google.mutate()}
        disabled={leaving}
      >
        <GoogleIcon />
        {leaving ? "Opening Google…" : "Continue with Google"}
      </Button>
      <div className="flex items-center gap-3 text-muted-foreground text-xs">
        <span className="h-px flex-1 bg-border" />
        or with email
        <span className="h-px flex-1 bg-border" />
      </div>
    </div>
  );
}
