import { dataOrThrow } from "@dop/api-client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/**
 * What the API has switched on for signing in: social providers, and
 * Turnstile's site key. Fixed per deployment.
 */
export function useSignInMethods() {
  return useQuery({
    queryKey: ["sign-in-methods"],
    queryFn: ({ signal }) =>
      dataOrThrow(api.GET("/v1/auth/providers", { signal })),
    staleTime: Number.POSITIVE_INFINITY,
  });
}
