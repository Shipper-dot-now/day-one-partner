"use client";

import { ApiError, dataOrThrow } from "@dop/api-client";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api";

type StoredPass = { pass: string; expiresAt: string };

const storageKey = (hostname: string) => `dop-site-pass:${hostname}`;

function readPass(hostname: string): string | null {
  try {
    const raw = window.sessionStorage.getItem(storageKey(hostname));
    if (!raw) return null;
    const stored = JSON.parse(raw) as StoredPass;
    return new Date(stored.expiresAt) > new Date() ? stored.pass : null;
  } catch {
    return null;
  }
}

/**
 * The pass to this company's portal, kept for this browser tab only
 * (sessionStorage): closing the tab signs out. It only ever opens this one
 * company's read-only portal, never a Day One Partner account.
 */
export function useSitePass(hostname: string) {
  const [pass, setPass] = useState<string | null | undefined>(undefined);
  useEffect(() => setPass(readPass(hostname)), [hostname]);
  const save = useCallback(
    (next: StoredPass | null) => {
      try {
        if (next) {
          window.sessionStorage.setItem(
            storageKey(hostname),
            JSON.stringify(next),
          );
        } else {
          window.sessionStorage.removeItem(storageKey(hostname));
        }
      } catch {
        // Storage can be off: the pass still lasts until the page reloads.
      }
      setPass(next?.pass ?? null);
    },
    [hostname],
  );
  return { pass, save };
}

/**
 * Emails a sign-in code; with `slug`, signing in also applies to it.
 * `onSent` gets the address it went to.
 */
export function useSendSiteCode(
  hostname: string,
  onSent: (email: string) => void,
) {
  return useMutation({
    onSuccess: (_answer, body) => onSent(body.email),
    mutationFn: (body: { email: string; slug?: string }) =>
      dataOrThrow(
        api.POST("/v1/sites/{hostname}/code", {
          params: { path: { hostname } },
          body,
        }),
      ),
  });
}

/** Trades the emailed code for a pass, handed to `onSignedIn`. */
export function useSiteSignIn(
  hostname: string,
  onSignedIn: (pass: StoredPass) => void,
) {
  return useMutation({
    onSuccess: onSignedIn,
    mutationFn: (body: {
      email: string;
      code: string;
      slug?: string;
      name?: string;
    }) =>
      dataOrThrow(
        api.POST("/v1/sites/{hostname}/session", {
          params: { path: { hostname } },
          body,
        }),
      ),
  });
}

/** The signed-in affiliate's memberships and payments with this company. */
export function useSitePortal(hostname: string, pass: string | null) {
  return useQuery({
    queryKey: ["site-portal", hostname, pass],
    enabled: pass !== null,
    retry: (count, error) =>
      !(error instanceof ApiError && error.status === 401) && count < 2,
    queryFn: ({ signal }) =>
      dataOrThrow(
        api.GET("/v1/sites/{hostname}/portal", {
          params: {
            path: { hostname },
            header: { authorization: `Bearer ${pass}` },
          },
          signal,
        }),
      ),
  });
}

/** Whether a failed read means the pass has run out. */
export const passExpired = (error: Error | null) =>
  error instanceof ApiError && error.status === 401;
