import { describe, expect, it } from "vitest";
import { absoluteUrl, describeFile, formatBytes, refusalOf } from "./describe";

describe("file details", () => {
  it.each([
    [512, "512 B"],
    [12_345, "12 KB"],
    [1_400_000, "1.4 MB"],
    [5_000_000, "5 MB"],
  ])("writes %i bytes as %s", (bytes, text) => {
    expect(formatBytes(bytes)).toBe(text);
  });

  it("gives an image's size, then its kind and weight", () => {
    expect(
      describeFile({ type: "image/png", size: 12_000, width: 728, height: 90 }),
    ).toBe("728 × 90 · PNG · 12 KB");
    expect(
      describeFile({
        type: "application/pdf",
        size: 1_400_000,
        width: null,
        height: null,
      }),
    ).toBe("PDF · 1.4 MB");
  });

  it("refuses files that are too large or empty before sending them", () => {
    expect(refusalOf({ name: "a.png", size: 5_000_001 })).toMatch(/over 5 MB/);
    expect(refusalOf({ name: "a.png", size: 0 })).toMatch(/empty/);
    expect(refusalOf({ name: "a.png", size: 10 })).toBeNull();
  });

  it("makes a file's address full, for other sites", () => {
    expect(absoluteUrl("/v1/files/1/b.png", "https://partners.acme.test")).toBe(
      "https://partners.acme.test/v1/files/1/b.png",
    );
  });
});
