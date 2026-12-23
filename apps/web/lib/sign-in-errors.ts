/**
 * Plain-language versions of the `?error=` codes a failed Google sign-in
 * returns with (from Google itself or from Better Auth's OAuth callback).
 */
const messages: Record<string, string> = {
  access_denied: "Google sign-in was cancelled.",
  account_not_linked:
    "There's already an account with this email, and Google couldn't confirm it's yours. Sign in with your email instead, or reset your password.",
  email_not_verified:
    "Google hasn't verified that email address, so we can't use it to sign in.",
  signup_disabled: "Sign-ups are closed right now.",
};

const fallback = "Google sign-in didn't complete. Please try again.";

export function signInErrorMessage(code: string | null): string | null {
  if (!code) return null;
  return messages[code] ?? fallback;
}
