import { createRoute, OpenAPIHono, z } from "@hono/zod-openapi";
import { socialProvidersOf } from "../auth/auth.ts";
import type { AppDeps, AppEnv } from "../context.ts";

const SignInMethods = z
  .object({
    socialProviders: z.array(z.enum(["google"])),
    /** Cloudflare Turnstile's site key, when sign-in forms must show it. */
    turnstileSiteKey: z.string().nullable(),
  })
  .openapi("SignInMethods");

const providers = createRoute({
  method: "get",
  path: "/v1/auth/providers",
  summary: "Sign-in methods offered besides email and password",
  responses: {
    200: {
      description: "The configured social sign-in providers",
      content: { "application/json": { schema: SignInMethods } },
    },
  },
});

export function authProviderRoutes({ auth, turnstileSiteKey }: AppDeps) {
  const socialProviders = socialProvidersOf(auth);
  return new OpenAPIHono<AppEnv>().openapi(providers, (c) =>
    c.json({ socialProviders, turnstileSiteKey }, 200),
  );
}
