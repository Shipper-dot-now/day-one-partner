import { describe, expect, it } from "vitest";
import {
  bannerHtml,
  cleanFileName,
  imageSizeOf,
  programFileTypeOf,
} from "./program-files.ts";

const bytes = (...parts: (number[] | string)[]) =>
  Uint8Array.from(
    parts.flatMap((part) =>
      typeof part === "string"
        ? [...part].map((char) => char.charCodeAt(0))
        : part,
    ),
  );

const u32 = (n: number) => [
  n >>> 24,
  (n >>> 16) & 255,
  (n >>> 8) & 255,
  n & 255,
];

// Headers as the formats lay them out, with made-up sizes.
const PNG = bytes(
  [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a],
  u32(13),
  "IHDR",
  u32(728),
  u32(90),
);
const GIF = bytes("GIF89a", [0x2c, 0x01, 0xfa, 0x00]);
const JPEG = bytes(
  [0xff, 0xd8],
  // An APP0 segment of 16 bytes to skip.
  [0xff, 0xe0, 0x00, 0x10],
  new Array(14).fill(0),
  // SOF0: length, precision, height 250, width 300.
  [0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0xfa, 0x01, 0x2c, 0x03],
);
const webp = (chunk: string, body: number[]) =>
  bytes("RIFF", [0, 0, 0, 0], "WEBP", chunk, [0, 0, 0, 0], body);
// VP8: frame tag, start code, then 14-bit width and height.
const WEBP_LOSSY = webp(
  "VP8 ",
  [0, 0, 0, 0x9d, 0x01, 0x2a, 0xa0, 0x00, 0x58, 0x02],
);
// VP8L: signature, then width-1 and height-1 in 14 bits each.
const vp8l = (w: number, h: number) => {
  const bits = (w - 1) | ((h - 1) << 14);
  return [
    0x2f,
    bits & 255,
    (bits >> 8) & 255,
    (bits >> 16) & 255,
    (bits >> 24) & 255,
  ];
};
const WEBP_LOSSLESS = webp("VP8L", vp8l(320, 50));
// VP8X: flags, reserved, then 24-bit width-1 and height-1.
const WEBP_EXTENDED = webp(
  "VP8X",
  [0, 0, 0, 0, 0x2b, 0x01, 0x00, 0xf9, 0x00, 0x00],
);

describe("what a file really is", () => {
  it.each([
    [PNG, "image/png"],
    [JPEG, "image/jpeg"],
    [GIF, "image/gif"],
    [WEBP_LOSSY, "image/webp"],
    [bytes("%PDF-1.7"), "application/pdf"],
    [bytes([0x50, 0x4b, 0x03, 0x04]), "application/zip"],
  ])("knows %#", (file, type) => {
    expect(programFileTypeOf(file)).toBe(type);
  });

  it.each([
    ["an SVG", bytes('<svg xmlns="http://www.w3.org/2000/svg">')],
    ["a web page", bytes("<!doctype html>")],
    ["an empty file", bytes()],
    ["a program", bytes("MZ")],
  ])("refuses %s", (_, file) => {
    expect(programFileTypeOf(file)).toBeNull();
  });
});

describe("an image's size", () => {
  it.each([
    [PNG, "image/png", { width: 728, height: 90 }],
    [GIF, "image/gif", { width: 300, height: 250 }],
    [JPEG, "image/jpeg", { width: 300, height: 250 }],
    [WEBP_LOSSY, "image/webp", { width: 160, height: 600 }],
    [WEBP_LOSSLESS, "image/webp", { width: 320, height: 50 }],
    [WEBP_EXTENDED, "image/webp", { width: 300, height: 250 }],
  ] as const)("reads %#", (file, type, size) => {
    expect(imageSizeOf(file, type)).toEqual(size);
  });

  it("gives none for other files or a cut-off header", () => {
    expect(imageSizeOf(bytes("%PDF-1.7"), "application/pdf")).toBeNull();
    expect(imageSizeOf(PNG.subarray(0, 12), "image/png")).toBeNull();
    expect(imageSizeOf(JPEG.subarray(0, 10), "image/jpeg")).toBeNull();
  });
});

describe("file names", () => {
  it.each([
    ["banner 728x90.png", "banner 728x90.png"],
    ["C:\\Users\\me\\Desktop\\kit.pdf", "kit.pdf"],
    ["../../etc/passwd", "passwd"],
    ['a"b<c>.png', "abc.png"],
    ["...hidden", "hidden"],
    ["", "file"],
    ["???", "file"],
  ])("cleans %j", (name, cleaned) => {
    expect(cleanFileName(name)).toBe(cleaned);
  });
});

describe("banner code", () => {
  it("links the image to the affiliate's link, escaped", () => {
    expect(
      bannerHtml({
        imageUrl: "https://app.test/v1/files/1/b.png",
        link: "https://acme.test/?via=ada&x=1",
        alt: 'Acme "Pro"',
        width: 728,
        height: 90,
      }),
    ).toBe(
      '<a href="https://acme.test/?via=ada&amp;x=1"><img src="https://app.test/v1/files/1/b.png" alt="Acme &quot;Pro&quot;" width="728" height="90"></a>',
    );
  });

  it("leaves the size out when it isn't known", () => {
    expect(
      bannerHtml({
        imageUrl: "u",
        link: "l",
        alt: "a",
        width: null,
        height: null,
      }),
    ).toBe('<a href="l"><img src="u" alt="a"></a>');
  });
});
