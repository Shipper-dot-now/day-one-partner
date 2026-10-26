import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./src/test/global-setup.ts"],
    // Run inside workerd by vitest.cloudflare.config.ts instead.
    exclude: ["**/node_modules/**", "src/**/*.cloudflare.test.ts"],
    // Files share this package's test database; run them one at a time.
    fileParallelism: false,
  },
});
