"use client";

import { dataOrThrow } from "@dop/api-client";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/lib/api";

/**
 * The customer's token from the page's address, read once and then removed
 * from it, so it can't leak through history, bookmarks or screenshots.
 */
export function takeToken(): string | null {
  const url = new URL(window.location.href);
  const token = url.searchParams.get("token");
  if (token) {
    url.searchParams.delete("token");
    window.history.replaceState(null, "", url.pathname + url.search + url.hash);
  }
  return token;
}

/** Trades the company-signed token for a pass, kept in memory only. */
export function useEmbedPass(slug: string, token: string | null) {
  return useQuery({
    queryKey: ["embed-pass", slug, token],
    enabled: token !== null,
    // A token can only be traded while it's fresh; never refetch it.
    staleTime: Number.POSITIVE_INFINITY,
    retry: false,
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.POST("/v1/embed/{slug}/session", {
          params: { path: { slug } },
          body: { token: token ?? "" },
          signal,
        }),
      ),
  });
}

/** The embedded customer's membership: links, posts and earnings. */
export function useEmbedMembership(pass: string | undefined) {
  return useQuery({
    queryKey: ["embed-membership", pass],
    enabled: pass !== undefined,
    retry: false,
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/embed/membership", {
          params: { header: { authorization: `Bearer ${pass}` } },
          signal,
        }),
      ),
  });
}
