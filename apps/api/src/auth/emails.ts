import { authTables, type Database } from "@dop/db";
import type { Mailer } from "@dop/email";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { AuthEmailUnavailableError } from "../mailer.ts";

export const AUTH_LINK_SECONDS = 3600;
export const INVITATION_SECONDS = 48 * 3600;
type AuthEmailInput = {
  user: { email: string; name: string };
  url: string;
  token: string;
};

/** Decode only our freshly generated JWT's expiry; auth verifies its signature. */
function verificationExpiry(token: string): string {
  try {
    const payload = JSON.parse(
      Buffer.from(token.split(".")[1] ?? "", "base64url").toString(),
    );
    const { exp } = z
      .object({ exp: z.number().int().positive() })
      .parse(payload);
    return new Date(exp * 1000).toISOString();
  } catch {
    throw new Error("Verification email token missing expiry");
  }
}

export function verificationEmail(mailer: Mailer) {
  return ({ user, url, token }: AuthEmailInput) =>
    mailer.send({
      to: user.email,
      expiresAt: verificationExpiry(token),
      template: { kind: "verification", name: user.name, actionUrl: url },
    });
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
