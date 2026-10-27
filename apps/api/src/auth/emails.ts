import { authTables, type Database } from "@dop/db";
import type { Mailer } from "@dop/email";
import { eq } from "drizzle-orm";
import { AuthEmailUnavailableError } from "../mailer.ts";

export const AUTH_LINK_SECONDS = 3600;
/** How long a sign-up's email code works. */
export const VERIFICATION_CODE_SECONDS = 10 * 60;
export const INVITATION_SECONDS = 48 * 3600;
type AuthEmailInput = {
  user: { email: string; name: string };
  url: string;
  token: string;
};

/**
 * Emails the code that confirms a new account's address, with a link that
 * opens the page with it filled in. The code rides after `#`, which browsers
 * never send to a server, so it stays out of logs and referrers. Only email
 * verification sends codes: the plugin's other code flows are switched off
 * (see auth.ts).
 */
export function verificationCodeEmail(deps: {
  db: Database;
  mailer: Mailer;
  webUrl: string;
}) {
  return async (input: { email: string; otp: string; type: string }) => {
    if (input.type !== "email-verification") return;
    const [user] = await deps.db
      .select({ name: authTables.user.name })
      .from(authTables.user)
      .where(eq(authTables.user.email, input.email));
    await deps.mailer.send({
      to: input.email,
      expiresAt: new Date(
        Date.now() + VERIFICATION_CODE_SECONDS * 1000,
      ).toISOString(),
      template: {
        kind: "verification-code",
        name: user?.name ?? "there",
        code: input.otp,
        actionUrl: `${deps.webUrl}/verify-email?${new URLSearchParams({ email: input.email })}#code=${input.otp}`,
      },
    });
  };
}

export function passwordResetEmail(deps: { db: Database; mailer: Mailer }) {
  return async ({ user, url, token }: AuthEmailInput) => {
    const expiresAt = await passwordResetExpiry(deps.db, token);
    await deps.mailer.send({
      to: user.email,
      expiresAt,
      template: { kind: "password-reset", name: user.name, actionUrl: url },
    });
  };
}

export function invitationEmail(mailer: Mailer, webUrl: string) {
  return (input: {
    email: string;
    id: string;
    organization: { name: string };
    inviter: { user: { name: string } };
    invitation: { expiresAt: Date };
  }) =>
    mailer.send({
      to: input.email,
      expiresAt: input.invitation.expiresAt.toISOString(),
      template: {
        kind: "invitation",
        workspaceName: input.organization.name,
        inviterName: input.inviter.user.name,
        actionUrl: `${webUrl}/invitations/${input.id}`,
      },
    });
}

async function passwordResetExpiry(
  db: Database,
  token: string,
): Promise<string> {
  try {
    const [record] = await db
      .select({ expiresAt: authTables.verification.expiresAt })
      .from(authTables.verification)
      .where(eq(authTables.verification.identifier, `reset-password:${token}`));
    if (!record) throw new Error("Missing verification record");
    return record.expiresAt.toISOString();
  } catch {
    // Drizzle errors include SQL parameters, which here contain a bearer token.
    throw new AuthEmailUnavailableError();
  }
}
