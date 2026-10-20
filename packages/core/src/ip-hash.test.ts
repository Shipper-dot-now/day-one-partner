import { describe, expect, it } from "vitest";
import { createIpHasher } from "./ip-hash.ts";

describe("createIpHasher", () => {
  it("hashes the same IP the same way for the same secret", () => {
    const a = createIpHasher("secret-one");
    const b = createIpHasher("secret-one");
    expect(a("203.0.113.7")).toBe(b("203.0.113.7"));
    expect(a("203.0.113.7")).not.toContain("203");
  });

  it("differs by IP and by secret", () => {
    const hash = createIpHasher("secret-one");
    expect(hash("203.0.113.7")).not.toBe(hash("203.0.113.8"));
    expect(createIpHasher("secret-two")("203.0.113.7")).not.toBe(
      hash("203.0.113.7"),
    );
  });
});
