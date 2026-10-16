import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    globalSetup: ["./src/test/global-setup.ts"],
    // Files share this package's test database; run them one at a time.
    fileParallelism: false,
  },
});
