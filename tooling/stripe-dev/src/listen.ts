import { listen, testKey } from "./stripe-cli.ts";

// `pnpm stripe:listen`: run beside `pnpm dev` so Stripe's test events reach
// the local API.
try {
  listen(testKey(), process.env.PORT ?? "3001");
} catch (error) {
  process.stderr.write(`${error instanceof Error ? error.message : error}\n`);
  process.exitCode = 1;
}
