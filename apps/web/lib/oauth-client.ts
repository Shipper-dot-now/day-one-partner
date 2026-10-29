import { z } from "zod";
import { authClient, unwrap } from "@/lib/auth-client";

/**
 * Calls for the pages an AI agent's authorization passes through
 * (/oauth/…). Each sends the page's signed query as `oauth_query`, which is
 * how Better Auth knows which authorization request it continues.
 */

const Redirect = z.object({ url: z.string() });
const PublicClient = z.object({ client_name: z.string().optional() });

/**
 * The page's query as Better Auth signed it: the signature, the list of
 * signed names, and those parameters only.
 */
export function signedOAuthQuery(search: string): string {
  const params = new URLSearchParams(search);
  const signed = new Set(params.getAll("ba_param"));
  const kept = new URLSearchParams();
  for (const [key, value] of params) {
    if (key === "sig" || key === "ba_param" || signed.has(key)) {
      kept.append(key, value);
    }
  }
  return kept.toString();
}

async function post(path: string, body: Record<string, unknown>) {
  const data = await unwrap(
    authClient.$fetch(path, {
      method: "POST",
      body: { ...body, oauth_query: signedOAuthQuery(window.location.search) },
    }),
  );
  return Redirect.parse(data).url;
}

/** Carries on after the workspace was chosen; resolves to where to go. */
export const continueAfterLogin = () =>
  post("/oauth2/continue", { postLogin: true });

/** Allows or denies the agent; resolves to where to go. */
export const answerConsent = (accept: boolean) =>
  post("/oauth2/consent", { accept });

/** What the agent called itself when it registered: unverified. */
export async function agentName(clientId: string): Promise<string> {
  const data = await unwrap(
    authClient.$fetch("/oauth2/public-client", {
      method: "GET",
      query: { client_id: clientId },
    }),
  );
  return PublicClient.parse(data).client_name ?? "An AI agent";
}
