import { describe, expect, it } from "vitest";
import { logoTypeOf, parseBrandColor, textColorOn } from "./brand.ts";

const bytes = (...values: number[]) => Uint8Array.from(values);

describe("logoTypeOf", () => {
  it("knows PNG, JPEG and WebP by their first bytes", () => {
    expect(
      logoTypeOf(bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0)),
    ).toBe("image/png");
    expect(logoTypeOf(bytes(0xff, 0xd8, 0xff, 0xe0))).toBe("image/jpeg");
    expect(
      logoTypeOf(
        bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x45, 0x42, 0x50),
      ),
    ).toBe("image/webp");
  });

  it("refuses anything else, whatever it's called", () => {
    const svg = new TextEncoder().encode("<svg onload=alert(1)>");
    expect(logoTypeOf(svg)).toBeNull();
    expect(logoTypeOf(bytes())).toBeNull();
    expect(
      logoTypeOf(
        bytes(0x52, 0x49, 0x46, 0x46, 1, 2, 3, 4, 0x57, 0x41, 0x56, 0x45),
      ),
    ).toBeNull();
  });
});

describe("parseBrandColor", () => {
  it("accepts hex colours, long or short", () => {
    expect(parseBrandColor(" #0A2A66 ")).toBe("#0a2a66");
    expect(parseBrandColor("#F80")).toBe("#ff8800");
  });

  it("refuses anything that isn't one", () => {
    for (const input of [
      "",
      "red",
      "0a2a66",
      "#12345",
      "#gggggg",
      "#0a2a66;x",
    ]) {
      expect(parseBrandColor(input)).toBeNull();
    }
  });
});

describe("textColorOn", () => {
  it("puts white on dark colours and black on light ones", () => {
    expect(textColorOn("#0a2a66")).toBe("#ffffff");
    expect(textColorOn("#000000")).toBe("#ffffff");
    expect(textColorOn("#ffe600")).toBe("#000000");
    expect(textColorOn("#ffffff")).toBe("#000000");
  });
});
