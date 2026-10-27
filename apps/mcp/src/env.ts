import { z } from "zod";

const origin = z.url().transform((value, context) => {
  const url = new URL(value);
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      ))
  ) {
    context.addIssue({
      code: "custom",
      message: "Use an HTTPS origin, or HTTP on localhost",
    });
    return z.NEVER;
  }
  return url.origin;
});

export const McpEnv = z.object({
  DOP_REWARDFUL_API_KEY: z.string().min(1).optional(),
  DOP_FIRSTPROMOTER_API_KEY: z.string().min(1).optional(),
  DOP_FIRSTPROMOTER_ACCOUNT_ID: z.string().min(1).optional(),
  DOP_TOLT_API_KEY: z.string().min(1).optional(),
  DOP_DUB_API_KEY: z.string().min(1).optional(),
  DOP_API_URL: origin,
  DOP_WEB_URL: origin,
  DOP_WORKSPACE_ID: z.string().min(1).max(100),
  DOP_SESSION_COOKIE: z
    .string()
    .min(1)
    .regex(/^[^\r\n]+$/)
    .optional(),
});

export type McpConfig = z.infer<typeof McpEnv>;
