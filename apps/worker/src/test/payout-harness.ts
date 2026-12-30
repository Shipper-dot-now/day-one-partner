import { randomBytes } from "node:crypto";
import {
  type Database,
  ledgerEntries,
  type Payout,
  payoutAccounts,
  payoutBatches,
  payouts,
} from "@dop/db";
import { createLogger } from "@dop/logger";
import { providerClients } from "@dop/providers";
import { createJobQueue } from "@dop/queue";
import { createTokenCipher } from "@dop/stripe";
import { eq } from "drizzle-orm";
import type { PayoutSendingDeps } from "../payout-sending/sender.ts";
import { seedProgram } from "./fixtures.ts";

export const cipher = createTokenCipher(randomBytes(32).toString("base64"));

/** What the fake PayPal answers; tests change it. */
export type FakePayPal = {
  /** Answer to creating a batch; a status other than 201 refuses it. */
  create: { status: number; body: unknown };
  /** Each item's status, by our payout id. */
  items: Record<string, string>;
  refuseToken: boolean;
  created: unknown[];
  /** Runs when the sender signs in, just before it sends. */
  onToken?: () => Promise<void>;
};

export function fakePayPal(): FakePayPal {
  return {
    create: {
      status: 201,
      body: { batch_header: { payout_batch_id: "PB-1" } },
    },
    items: {},
    refuseToken: false,
    created: [],
  };
}

function paypalFetch(state: FakePayPal) {
  return async (input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const request = new Request(input, init);
    const url = new URL(request.url);
    if (url.pathname === "/v1/oauth2/token") await state.onToken?.();
    if (url.pathname === "/v1/oauth2/token")
      return state.refuseToken
        ? new Response("{}", { status: 401 })
        : Response.json({ access_token: "t", app_id: "APP-1" });
    if (request.method === "POST") {
      state.created.push(await request.json());
      return Response.json(state.create.body, { status: state.create.status });
    }
    return Response.json({
      batch_header: { payout_batch_id: "PB-1", batch_status: "SUCCESS" },
      total_pages: 1,
      items: Object.entries(state.items).map(([key, status]) => ({
        payout_item_id: `ITEM-${key}`,
        transaction_status: status,
        payout_item: { sender_item_id: key },
      })),
    });
  };
}

export function payoutDeps(
  db: Database,
  state: FakePayPal,
  managedPayouts: PayoutSendingDeps["managedPayouts"] = null,
): PayoutSendingDeps {
  return {
    db,
    boss: createJobQueue(db),
    logger: createLogger("worker", "silent"),
    cipher,
    providerClients: providerClients(paypalFetch(state)),
    webUrl: "http://localhost:3000",
    livemode: false,
    automaticPayouts: true,
    managedPayouts,
  };
}

/**
 * A workspace with a PayPal account connected and one batch holding one
 * pending PayPal payout of 9.80 USD, asked to be sent.
 */
export async function seedSending(db: Database) {
  const seeded = await seedProgram(db);
  const { workspaceId, affiliate } = seeded;
  await db.insert(payoutAccounts).values({
    workspaceId,
    provider: "paypal",
    livemode: false,
    accountId: "APP-1",
    // Connected before anything was asked to be sent.
    connectedAt: new Date("2026-10-01T00:00:00Z"),
    credentialsCiphertext: cipher.encrypt(
      JSON.stringify({ clientId: "c", clientSecret: "s" }),
    ),
  });
  const [batch] = await db
    .insert(payoutBatches)
    .values({ workspaceId, livemode: false })
    .returning();
  if (!batch) throw new Error("no batch");
  const [payout] = await db
    .insert(payouts)
    .values({
      workspaceId,
      batchId: batch.id,
      affiliateId: affiliate.id,
      livemode: false,
      amount: 980n,
      currency: "USD",
      method: "paypal",
      recipientEmail: "ada@pay.test",
      recipientName: "Ada Lovelace",
      sentVia: "paypal",
      sendRequestedAt: new Date("2026-11-01T09:00:00Z"),
    })
    .returning();
  if (!payout) throw new Error("no payout");
  // What the payout pays is owed: a refund since would make it too much.
  await owe(db, { workspaceId, affiliateId: affiliate.id, amount: 980n });
  return { ...seeded, batch, payout };
}

/** Adds to (or, negative, takes off) what a promoter is owed in USD. */
export async function owe(
  db: Database,
  input: { workspaceId: string; affiliateId: string; amount: bigint },
) {
  await db.insert(ledgerEntries).values({
    ...input,
    livemode: false,
    kind: "opening_balance",
    currency: "USD",
    idempotencyKey: `test-owed:${randomBytes(6).toString("hex")}`,
  });
}

export async function payoutRow(db: Database, id: string): Promise<Payout> {
  const [row] = await db.select().from(payouts).where(eq(payouts.id, id));
  if (!row) throw new Error("payout missing");
  return row;
}
