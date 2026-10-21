import type { Auth } from "./auth.ts";

export const RESET_RESPONSE_MINIMUM_MS = 500;

/**
 * Reduce account-dependent timing differences in fast reset requests. Slow
 * requests still await durable delivery; requests taking longer than the
 * minimum can still differ in duration.
 */
export async function handleAuthRequest(
  auth: Pick<Auth, "handler">,
  request: Request,
): Promise<Response> {
  const path = new URL(request.url).pathname.replace(/\/+$/, "");
  if (
    request.method !== "POST" ||
    path !== "/api/auth/request-password-reset"
  ) {
    return auth.handler(request);
  }
  const started = performance.now();
  try {
    return await auth.handler(request);
  } finally {
    const remaining = RESET_RESPONSE_MINIMUM_MS - (performance.now() - started);
    if (remaining > 0) {
      await new Promise<void>((resolve) => setTimeout(resolve, remaining));
    }
  }
}
