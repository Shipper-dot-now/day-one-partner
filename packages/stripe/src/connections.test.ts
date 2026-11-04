import { randomBytes } from "node:crypto";
import { createDb, stripeConnections } from "@dop/db";
import { resetDatabase, seedWorkspace } from "@dop/db/testing";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, inject, it } from "vitest";
import {
  createConnectionStore,
  StripeAccountInUseError,
  StripeConnectionInactiveError,
} from "./connections.ts";
import {
  type StripeAppOAuth,
  type StripeAppToken,
  StripeOAuthError,
} from "./oauth.ts";
import { createTokenCipher } from "./token-cipher.ts";

const url = inject("databaseUrl");
const { db, close } = createDb(url, { maxConnections: 4 });
const cipher = createTokenCipher(randomBytes(32).toString("base64"));
let now = new Date("2026-10-13T12:00:00Z");

const token = (overrides: Partial<StripeAppToken> = {}): StripeAppToken => ({
  stripeAccountId: "acct_1",
  livemode: false,
  accessToken: "access_1",
  refreshToken: "refresh_1",
  accessTokenExpiresAt: new Date(now.getTime() + 60 * 60 * 1000),
  ...overrides,
});

/** Counts refreshes; each one rotates the refresh token, like Stripe does. */
function fakeOAuth(delayMs = 0) {
  const refreshedWith: string[] = [];
  const oauth: StripeAppOAuth = {
    authorizeUrl: () => "unused",
    exchangeCode: () => Promise.reject(new Error("unused")),
    async refresh(refreshToken) {
      refreshedWith.push(refreshToken);
      await new Promise((resolve) => setTimeout(resolve, delayMs));
      const n = refreshedWith.length + 1;
      return token({
        accessToken: `access_${n}`,
        refreshToken: `refresh_${n}`,
      });
    },
  };
  return { oauth, refreshedWith };
}

const store = (oauth = fakeOAuth().oauth) =>
  createConnectionStore({ db, cipher, oauth, now: () => now });

beforeEach(async () => {
  now = new Date("2026-10-13T12:00:00Z");
  await resetDatabase(url);
});
afterAll(() => close());

it.each(["key", "app", "disconnect"])(
  "clears restricted-key recovery progress on %s replacement",
  async (method) => {
    const workspace = await seedWorkspace(db);
    const input = {
      ...workspace,
      stripeAccountId: "acct_1",
      livemode: false,
      apiKey: "rk_test_original",
      eventsCursor: null,
    };
    const connection = await store().saveKey(input);
    await db
      .update(stripeConnections)
      .set({
        eventsRecoveryCursor: "evt_old_account",
        eventsRecoveryReady: true,
      })
      .where(eq(stripeConnections.id, connection.id));
    if (method === "key") {
      await store().saveKey({ ...input, stripeAccountId: "acct_2" });
    }
    if (method === "app") {
      await store().save({ ...workspace, token: token() });
    }
    if (method === "disconnect") {
      await store().disconnect(workspace.workspaceId, false);
    }
    const saved = await store().findForWorkspace(workspace.workspaceId, false);
    expect(saved).toMatchObject({
      id: connection.id,
      eventsRecoveryCursor: null,
      eventsRecoveryReady: false,
    });
  },
);

describe("save", () => {
  it("stores tokens encrypted", async () => {
    const { workspaceId, userId } = await seedWorkspace(db);

    const connection = await store().save({
      workspaceId,
      userId,
      token: token(),
    });

    expect(connection).toMatchObject({
      stripeAccountId: "acct_1",
      status: "active",
    });
    expect(connection.accessTokenCiphertext).not.toContain("access_1");
    expect(cipher.decrypt(connection.refreshTokenCiphertext ?? "")).toBe(
      "refresh_1",
    );
  });

  it("replaces and reactivates the workspace's earlier install", async () => {
    const { workspaceId, userId } = await seedWorkspace(db);
    await store().save({ workspaceId, userId, token: token() });
    await store().disconnect(workspaceId, false);

    const again = await store().save({
      workspaceId,
      userId,
      token: token({ stripeAccountId: "acct_2", refreshToken: "refresh_new" }),
    });

    const rows = await db.select().from(stripeConnections);
    expect(rows).toHaveLength(1);
    expect(again).toMatchObject({
      stripeAccountId: "acct_2",
      status: "active",
      revocationReason: null,
      revokedAt: null,
    });
  });

  it("refuses a Stripe account already connected to another workspace", async () => {
    const first = await seedWorkspace(db);
    const second = await seedWorkspace(db);
    await store().save({ ...first, token: token() });

    await expect(
      store().save({ ...second, token: token() }),
    ).rejects.toBeInstanceOf(StripeAccountInUseError);
  });

  it("lets another workspace connect the account once it's disconnected", async () => {
    const first = await seedWorkspace(db);
    const second = await seedWorkspace(db);
    await store().save({ ...first, token: token() });
    await store().disconnect(first.workspaceId, false);

    const moved = await store().save({ ...second, token: token() });

    expect(moved).toMatchObject({
      workspaceId: second.workspaceId,
      stripeAccountId: "acct_1",
      status: "active",
    });
    // Now the first can't take it back while the second has it.
    await expect(
      store().save({ ...first, token: token() }),
    ).rejects.toBeInstanceOf(StripeAccountInUseError);
  });
});

describe("accessToken", () => {
  it("returns the stored token while it is fresh", async () => {
    const { workspaceId, userId } = await seedWorkspace(db);
    const { oauth, refreshedWith } = fakeOAuth();
    const connection = await store(oauth).save({
      workspaceId,
      userId,
      token: token(),
    });

    expect(await store(oauth).credential(connection.id)).toBe("access_1");
    expect(refreshedWith).toEqual([]);
  });

  it("refreshes near expiry and keeps the rotated refresh token", async () => {
    const { workspaceId, userId } = await seedWorkspace(db);
    const { oauth, refreshedWith } = fakeOAuth();
    const connection = await store(oauth).save({
      workspaceId,
      userId,
      token: token(),
    });
    now = new Date(now.getTime() + 58 * 60 * 1000);

    expect(await store(oauth).credential(connection.id)).toBe("access_2");

    const [row] = await db
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.id, connection.id));
    expect(refreshedWith).toEqual(["refresh_1"]);
    expect(cipher.decrypt(row?.refreshTokenCiphertext ?? "")).toBe("refresh_2");
  });

  it("refreshes exactly once when callers race for an expired token", async () => {
    const { workspaceId, userId } = await seedWorkspace(db);
    const { oauth, refreshedWith } = fakeOAuth(50);
    const connection = await store(oauth).save({
      workspaceId,
      userId,
      token: token(),
    });
    now = new Date(now.getTime() + 2 * 60 * 60 * 1000);

    const tokens = await Promise.all([
      store(oauth).credential(connection.id),
      store(oauth).credential(connection.id),
      store(oauth).credential(connection.id),
    ]);

    expect(refreshedWith).toEqual(["refresh_1"]);
    expect(new Set(tokens)).toEqual(new Set(["access_2"]));
  });

  it("marks the install for reconnecting when Stripe rejects its refresh token", async () => {
    const { workspaceId, userId } = await seedWorkspace(db);
    const rejecting: StripeAppOAuth = {
      ...fakeOAuth().oauth,
      refresh: () =>
        Promise.reject(new StripeOAuthError("invalid_grant", "expired")),
    };
    const connection = await store().save({
      workspaceId,
      userId,
      token: token(),
    });
    now = new Date(now.getTime() + 2 * 60 * 60 * 1000);

    await expect(
      store(rejecting).credential(connection.id),
    ).rejects.toBeInstanceOf(StripeConnectionInactiveError);
    const [row] = await db
      .select()
      .from(stripeConnections)
      .where(eq(stripeConnections.id, connection.id));
    expect(row).toMatchObject({
      status: "revoked",
      revocationReason: "token_rejected",
      refreshTokenCiphertext: null,
    });
  });

  it("keeps the install through a passing Stripe outage", async () => {
    const { workspaceId, userId } = await seedWorkspace(db);
    const down: StripeAppOAuth = {
      ...fakeOAuth().oauth,
      refresh: () => Promise.reject(new Error("Stripe is down")),
    };
    const connection = await store().save({
      workspaceId,
      userId,
      token: token(),
    });
    now = new Date(now.getTime() + 2 * 60 * 60 * 1000);

    await expect(store(down).credential(connection.id)).rejects.toThrow(
      "Stripe is down",
    );
    const [row] = await db
      .select({ status: stripeConnections.status })
      .from(stripeConnections)
      .where(eq(stripeConnections.id, connection.id));
    expect(row?.status).toBe("active");
  });

  it("refuses a revoked connection", async () => {
    const { workspaceId, userId } = await seedWorkspace(db);
    const connection = await store().save({
      workspaceId,
      userId,
      token: token(),
    });

    expect(await store().disconnect(workspaceId, false)).toBe(true);
    await expect(store().credential(connection.id)).rejects.toBeInstanceOf(
      StripeConnectionInactiveError,
    );
  });

  it("deletes the credentials when a connection ends", async () => {
    const { workspaceId, userId } = await seedWorkspace(db);
    await store().save({ workspaceId, userId, token: token() });
    await store().disconnect(workspaceId, false);

    const [row] = await db.select().from(stripeConnections);
    expect(row).toMatchObject({
      status: "revoked",
      revocationReason: "disconnected",
      accessTokenCiphertext: null,
      refreshTokenCiphertext: null,
      apiKeyCiphertext: null,
    });
    expect(await store().disconnect(workspaceId, false)).toBe(false);
  });
});
