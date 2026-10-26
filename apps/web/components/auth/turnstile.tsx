"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { useSignInMethods } from "./sign-in-methods";

const SCRIPT =
  "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

type TurnstileApi = {
  render(
    container: HTMLElement,
    options: {
      sitekey: string;
      appearance: "interaction-only";
      size: "flexible";
      callback: (token: string) => void;
      "expired-callback": () => void;
      "error-callback": () => void;
    },
  ): string;
  reset(widgetId: string): void;
  remove(widgetId: string): void;
};

declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

let loading: Promise<TurnstileApi> | undefined;

/** Cloudflare's script, added to the page once. */
function loadTurnstile(): Promise<TurnstileApi> {
  loading ??= new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = SCRIPT;
    script.async = true;
    script.onload = () =>
      window.turnstile
        ? resolve(window.turnstile)
        : reject(new Error("Turnstile didn't load"));
    script.onerror = () => {
      loading = undefined;
      reject(new Error("Turnstile didn't load"));
    };
    document.head.append(script);
  });
  return loading;
}

/**
 * Cloudflare Turnstile for an auth form, only when the API has it switched
 * on (both keys set). Most visitors never see it: it shows only when
 * Cloudflare wants them to click. `headers()` hands over the current token
 * for the request and asks for a fresh one, since each is single-use.
 */
export function useTurnstile(): {
  element: ReactNode;
  headers: () => Record<string, string>;
} {
  const siteKey = useSignInMethods().data?.turnstileSiteKey ?? null;
  const container = useRef<HTMLDivElement>(null);
  const widget = useRef<string | null>(null);
  const [token, setToken] = useState<string | null>(null);

  useEffect(() => {
    if (!siteKey) return;
    let cancelled = false;
    loadTurnstile().then(
      (turnstile) => {
        if (cancelled || !container.current) return;
        widget.current = turnstile.render(container.current, {
          sitekey: siteKey,
          appearance: "interaction-only",
          size: "flexible",
          callback: setToken,
          "expired-callback": () => setToken(null),
          "error-callback": () => setToken(null),
        });
      },
      // Left without a token: submitting explains what's wrong.
      () => setToken(null),
    );
    return () => {
      cancelled = true;
      if (widget.current) window.turnstile?.remove(widget.current);
      widget.current = null;
    };
  }, [siteKey]);

  return {
    element: siteKey ? <div ref={container} /> : null,
    headers: (): Record<string, string> => {
      if (!siteKey) return {};
      if (!token) {
        throw new Error(
          "Please wait a moment for the security check, then try again.",
        );
      }
      setToken(null);
      if (widget.current) window.turnstile?.reset(widget.current);
      return { "x-captcha-response": token };
    },
  };
}
