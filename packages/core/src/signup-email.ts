import { createHash } from "node:crypto";

/**
 * How a sign-up's email is kept: a hash, never the address. Salted with
 * the workspace, so the same address can't be matched across companies.
 * The API hashes it when the tracking script reports a sign-up, and the
 * worker when a payment arrives, to recognise the same person paying from
 * another device or browser.
 */
export function signupEmailHash(workspaceId: string, email: string): string {
  return createHash("sha256")
    .update(`${workspaceId}\n${email.trim().toLowerCase()}`)
    .digest("base64url");
}
