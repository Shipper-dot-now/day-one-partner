import { organizationClient } from "better-auth/client/plugins";
import { createAuthClient } from "better-auth/react";

/** Talks to the API's Better Auth routes through this app's own origin. */
export const authClient = createAuthClient({
  plugins: [organizationClient()],
});

export type Session = typeof authClient.$Infer.Session;

/** Better Auth returns `{ data, error }`; this turns errors into exceptions. */
export async function unwrap<T>(
  call: Promise<{
    data: T | null;
    error: { message?: string | undefined } | null;
  }>,
): Promise<T> {
  const { data, error } = await call;
  if (error || data === null) {
    throw new Error(error?.message ?? "Something went wrong");
  }
  return data;
}
