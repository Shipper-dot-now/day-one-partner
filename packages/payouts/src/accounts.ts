import {
  type Executor,
  type PAYOUT_METHODS,
  type PayoutAccount,
  payoutAccounts,
} from "@dop/db";
import type { TokenCipher } from "@dop/stripe";
import { and, eq } from "drizzle-orm";

export type PayoutProvider = (typeof PAYOUT_METHODS)[number];

export type AccountScope = {
  workspaceId: string;
  provider: PayoutProvider;
  livemode: boolean;
};

const scoped = (scope: AccountScope) =>
  and(
    eq(payoutAccounts.workspaceId, scope.workspaceId),
    eq(payoutAccounts.provider, scope.provider),
    eq(payoutAccounts.livemode, scope.livemode),
  );

/** The workspace's account with a payout provider, active or not. */
export async function findPayoutAccount(
  db: Executor,
  scope: AccountScope,
): Promise<PayoutAccount | null> {
  const [account] = await db.select().from(payoutAccounts).where(scoped(scope));
  return account ?? null;
}

/** The credentials an active account was saved with, decrypted. */
export function accountCredentials<T>(
  cipher: TokenCipher,
  account: PayoutAccount,
): T | null {
  if (account.status !== "active" || !account.credentialsCiphertext)
    return null;
  return JSON.parse(cipher.decrypt(account.credentialsCiphertext)) as T;
}

/** Saves the workspace's account, replacing an earlier one. */
export async function savePayoutAccount(
  db: Executor,
  input: AccountScope & {
    cipher: TokenCipher;
    userId: string;
    accountId: string;
    accountName: string | null;
    credentials: unknown;
    at: Date;
  },
): Promise<PayoutAccount> {
  const values = {
    accountId: input.accountId,
    accountName: input.accountName,
    status: "active" as const,
    revocationReason: null,
    credentialsCiphertext: input.cipher.encrypt(
      JSON.stringify(input.credentials),
    ),
    connectedByUserId: input.userId,
    connectedAt: input.at,
    revokedAt: null,
  };
  const [account] = await db
    .insert(payoutAccounts)
    .values({
      workspaceId: input.workspaceId,
      provider: input.provider,
      livemode: input.livemode,
      ...values,
    })
    .onConflictDoUpdate({
      target: [
        payoutAccounts.workspaceId,
        payoutAccounts.provider,
        payoutAccounts.livemode,
      ],
      set: values,
    })
    .returning();
  if (!account) throw new Error("The payout account wasn't saved");
  return account;
}

/** Ends an account and deletes its credentials. True if one was active. */
export async function revokePayoutAccount(
  db: Executor,
  input: {
    accountId: string;
    reason: "disconnected" | "credentials_rejected";
    at: Date;
  },
): Promise<boolean> {
  const ended = await db
    .update(payoutAccounts)
    .set({
      status: "revoked",
      revocationReason: input.reason,
      credentialsCiphertext: null,
      revokedAt: input.at,
    })
    .where(
      and(
        eq(payoutAccounts.id, input.accountId),
        eq(payoutAccounts.status, "active"),
      ),
    )
    .returning({ id: payoutAccounts.id });
  return ended.length > 0;
}
