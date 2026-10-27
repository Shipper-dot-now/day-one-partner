import { describe, expect, it } from "vitest";
import { importedProgramSlugs, programSlugName } from "./program-slug.ts";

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

describe("programSlugName", () => {
  it("adds the workspace name only when the program doesn't name it", () => {
    expect(programSlugName("Tidewren", "Silver")).toBe("Tidewren Silver");
    expect(programSlugName("Tidewren", "Tidewren Silver")).toBe(
      "Tidewren Silver",
    );
    expect(programSlugName("Tidewren (demo)", "Tidewren Gold Affiliates")).toBe(
      "Tidewren Gold Affiliates",
    );
    expect(programSlugName("Acme Inc.", "Acme")).toBe("Acme");
    expect(programSlugName("Tidewren", "Tidewrens Partners")).toBe(
      "Tidewren Tidewrens Partners",
    );
  });

  it("keeps the workspace name for short or empty names", () => {
    expect(programSlugName("", "Gold")).toBe("Gold");
    expect(programSlugName("AI Co", "AI Partners")).toBe("AI Co AI Partners");
  });
});
