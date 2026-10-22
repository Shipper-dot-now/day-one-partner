import * as affiliates from "./affiliates.ts";
import * as auth from "./auth.ts";
import * as billing from "./billing.ts";
import * as commissions from "./commissions.ts";
import * as embed from "./embed.ts";
import * as events from "./events.ts";
import * as payouts from "./payouts.ts";
import * as promo from "./promo.ts";
import * as promotionCodes from "./promotion-codes.ts";
import * as stripe from "./stripe.ts";
import * as tracking from "./tracking.ts";

/** Every table, for the Drizzle client's relational queries. */
export const schema = {
  ...affiliates,
  ...auth,
  ...billing,
  ...commissions,
  ...embed,
  ...events,
  ...payouts,
  ...promo,
  ...promotionCodes,
  ...stripe,
  ...tracking,
};

/** The tables Better Auth's Drizzle adapter reads and writes. */
export const authTables = auth;
