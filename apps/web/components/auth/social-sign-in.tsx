"use client";

import { dataOrThrow } from "@dop/api-client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Button } from "@/components/ui/button";
import { api } from "@/lib/api";
import { authClient, unwrap } from "@/lib/auth-client";
import { GoogleIcon } from "./google-icon";

/** Which sign-in methods the API has switched on; fixed per deployment. */
function useSocialProviders() {
  return useQuery({
    queryKey: ["sign-in-methods"],
    queryFn: ({ signal }) =>
      dataOrThrow(api.GET("/v1/auth/providers", { signal })),
    select: (methods) => methods.socialProviders,
    staleTime: Number.POSITIVE_INFINITY,
  });
}

/**
 * "Continue with Google", above the email form, when Google is configured.
 * Google returns to `next`; a failure comes back to sign-in with `?error=`.
 */
export function SocialSignIn({ next }: { next: string }) {
  const { data: providers = [] } = useSocialProviders();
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
