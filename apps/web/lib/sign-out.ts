import { toast } from "sonner";
import { authClient } from "./auth-client";

let signingOut = false;

/**
 * True from the moment someone chooses to sign out. Pages that require a
 * session would otherwise see it vanish and send the visitor to sign in with
 * `?next=` set to the page they left, and whoever signs in next in that tab
 * would land on the previous person's page.
 */
export function isSigningOut(): boolean {
  return signingOut;
}

/**
 * Signs out, then loads the sign-in page afresh, which also drops every
 * cached answer about the account that just left.
 */
export async function signOut(): Promise<void> {
  signingOut = true;
  const { error } = await authClient.signOut();
  if (error) {
    signingOut = false;
    toast.error("Couldn't sign you out. Try again.");
    return;
  }
  window.location.replace("/sign-in");
}
