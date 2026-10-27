import { emailOTPClient, organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** Talks to the API's Better Auth routes through this app's own origin. */
export const authClient = createAuthClient({
  plugins: [organizationClient(), emailOTPClient()],
});

export type Session = typeof authClient.$Infer.Session;

/** A failed Better Auth call, with its code ("EMAIL_NOT_VERIFIED", …). */
export class AuthError extends Error {
  readonly code: string | undefined;

  constructor(message: string, code: string | undefined) {
    super(message);
    this.name = "AuthError";
    this.code = code;
  }
}

/** Better Auth returns `{ data, error }`; this turns errors into exceptions. */
export async function unwrap<T>(
  call: Promise<{
    data: T | null;
    error: { message?: string | undefined; code?: string | undefined } | null;
  }>,
): Promise<T> {
  const { data, error } = await call;
  if (error || data === null) {
    throw new AuthError(error?.message ?? "Something went wrong", error?.code);
  }
  return data;
}
