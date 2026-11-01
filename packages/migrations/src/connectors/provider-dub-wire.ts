import { z } from "zod";

const nullableText = z.string().nullable().optional();
const date = z.iso.datetime({ offset: true });
export const dubLink = z.object({
  id: z.string(),
  key: z.string(),
  shortLink: z.url(),
  url: z.url(),
});
export const dubPartner = z.object({
  id: z.string(),
  partnerId: z.string(),
  programId: z.string(),
  email: nullableText,
  name: z.string(),
  status: z.string(),
  links: z.array(dubLink).nullable().optional(),
  groupId: nullableText,
  defaultPayoutMethod: nullableText,
  paypalEmail: nullableText,
  clickRewardId: nullableText,
  leadRewardId: nullableText,
  saleRewardId: nullableText,
  referralRewardId: nullableText,
  customRewardId: nullableText,
});
export const dubCustomer = z.object({
  id: z.string(),
  externalId: z.string(),
  createdAt: date,
  email: nullableText,
  name: nullableText,
  stripeCustomerId: nullableText,
  firstSaleAt: date.nullable().optional(),
  subscriptionCanceledAt: date.nullable().optional(),
  programId: nullableText,
  partner: z
    .object({ id: z.string(), email: nullableText })
    .nullable()
    .optional(),
  link: dubLink.extend({ programId: nullableText }).nullable().optional(),
});
export const dubCommission = z.object({
  id: z.string(),
  type: z.string(),
  earnings: z.number(),
  currency: z.string(),
  status: z.string(),
  invoiceId: nullableText,
  paidAt: date.nullable(),
  createdAt: date,
  partner: z.object({ id: z.string(), groupId: nullableText }),
  customer: z.object({ id: z.string() }).nullable().optional(),
});
export const dubDiscountCode = z.object({
  code: z.string(),
  partnerId: z.string(),
  disabledAt: date.nullable().optional(),
});
export type DubPartner = z.infer<typeof dubPartner>;
export type DubCustomer = z.infer<typeof dubCustomer>;
export type DubCommission = z.infer<typeof dubCommission>;
