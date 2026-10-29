import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { setupGuide } from "./setup-guide.ts";
import { readSkill, renderSetupGuide } from "./setup-guide-source.ts";

describe("setup guide", () => {
  it("is the setup skill, word for word", () => {
    // If this fails, run `pnpm --filter @dop/api setup-guide:generate`.
    expect(setupGuide).toBe(readSkill());
    expect(
      readFileSync(new URL("./setup-guide.ts", import.meta.url), "utf8"),
    ).toBe(renderSetupGuide(readSkill()));
  });
});
