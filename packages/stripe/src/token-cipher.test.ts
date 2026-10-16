import { randomBytes } from "node:crypto";
import { describe, expect, it } from "vitest";
import { createTokenCipher } from "./token-cipher.ts";

const key = () => randomBytes(32).toString("base64");

describe("createTokenCipher", () => {
  it("round-trips a token", () => {
    const cipher = createTokenCipher(key());
    expect(cipher.decrypt(cipher.encrypt("rt_secret"))).toBe("rt_secret");
  });

  it("never stores the plaintext and never repeats a ciphertext", () => {
    const cipher = createTokenCipher(key());
    const first = cipher.encrypt("rt_secret");
    expect(first).not.toContain("rt_secret");
    expect(cipher.encrypt("rt_secret")).not.toBe(first);
  });

  it("rejects a tampered ciphertext", () => {
    const cipher = createTokenCipher(key());
    const [version, iv, tag, body = ""] = cipher
      .encrypt("rt_secret")
      .split(".");
    const flipped = `${body.slice(0, -1)}${body.endsWith("A") ? "B" : "A"}`;
    expect(() =>
      cipher.decrypt([version, iv, tag, flipped].join(".")),
    ).toThrow();
  });

  it("rejects a ciphertext from a different key", () => {
    const encrypted = createTokenCipher(key()).encrypt("rt_secret");
    expect(() => createTokenCipher(key()).decrypt(encrypted)).toThrow();
  });

  it("refuses a key that is not 32 bytes", () => {
    expect(() => createTokenCipher(randomBytes(16).toString("base64"))).toThrow(
      /32 random bytes/,
    );
  });
});
