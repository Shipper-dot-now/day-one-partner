import { configDefaults, defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Unit tests only; e2e/ holds the Playwright suite.
    include: ["**/*.test.{ts,tsx}"],
    exclude: [...configDefaults.exclude, "e2e/**", ".next/**"],
  },
});
