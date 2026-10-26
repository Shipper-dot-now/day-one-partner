import { describe, expect, it } from "vitest";
import { importedProgramSlugs } from "./program-slug.ts";

describe("importedProgramSlugs", () => {
  it("starts readable, then numbers, then random suffixes", () => {
    const slugs = [...importedProgramSlugs("Tidewren (demo) Silver")];
    expect(slugs.slice(0, 3)).toEqual([
      "tidewren-demo-silver",
      "tidewren-demo-silver-2",
      "tidewren-demo-silver-3",
    ]);
    expect(slugs.at(-1)).toMatch(/^tidewren-demo-silver-[0-9a-f]{6}$/);
    for (const slug of slugs)
      expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
  });

  it("falls back when the names have nothing usable", () => {
    expect(importedProgramSlugs("✨ ✨").next().value).toBe("program");
  });
});
