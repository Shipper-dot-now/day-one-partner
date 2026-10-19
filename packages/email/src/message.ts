import { z } from "zod";

const actionUrl = z.url().refine((value) => {
  if (!URL.canParse(value)) return false;
  const url = new URL(value);
  return (
    ["http:", "https:"].includes(url.protocol) && !url.username && !url.password
  );
}, "Email links must use HTTP or HTTPS without credentials");

/** Add a named template here and its copy in templates.ts for each new use. */
export const emailSchema = z.object({
  to: z.email(),
  expiresAt: z.iso.datetime(),
  template: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("verification"), name: z.string(), actionUrl }),
    z.object({
      kind: z.literal("affiliate-approved"),
      name: z.string(),
      programName: z.string(),
      actionUrl,
    }),
    z.object({
      kind: z.literal("password-reset"),
      name: z.string(),
      actionUrl,
    }),
    z.object({
      kind: z.literal("invitation"),
      workspaceName: z.string(),
      inviterName: z.string(),
      actionUrl,
    }),
  ]),
});

export type Email = z.infer<typeof emailSchema>;
export type Mailer = { send: (email: Email) => Promise<void> };
export type RenderedEmail = {
  to: string;
  subject: string;
  html: string;
  text: string;
};
export type EmailTransport = { send: (email: RenderedEmail) => Promise<void> };
